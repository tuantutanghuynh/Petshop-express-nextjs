import { execFileSync } from 'child_process';
import { PassThrough } from 'stream';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { v2 as cloudinary, type UploadApiResponse, type UploadResponseCallback } from 'cloudinary';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../app';
import { assertProductionConfig } from '../config/env';
import { verifyAccessToken } from '../services/jwt.service';
import { markdownToEmailHtml } from '../services/newsletterEmail.service';
import { freshIp } from './helpers';
import { adminToken, customerToken } from './helpers/tokens';

// Audit 2026-12-13, wave 2. No database here: everything below must be refused before Prisma is
// reached, so a 500 means the bad value got through.

const STRONG = 'Abcdef1!';
const post = (url: string, body: object, token?: string) => {
  const req = request(app).post(`/api/v1${url}`).set('X-Forwarded-For', freshIp());
  return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
};
const expect422 = (res: request.Response, path?: string) => {
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe('VALIDATION_ERROR');
  if (path) expect((res.body.error.details as { path: string }[]).map((d) => d.path)).toContain(path);
};

describe('validation errors (S-6)', () => {
  it('never send back what was typed, passwords above all', async () => {
    const res = await post('/auth/register', { email: 'user@example.com', password: 'Hunter2hunter2', confirmPassword: 'Other-Secret-9!' });
    expect422(res, 'password');
    expect(JSON.stringify(res.body)).not.toMatch(/Hunter2|Other-Secret/);
    for (const d of res.body.error.details) expect(Object.keys(d).sort()).toEqual(['location', 'msg', 'path', 'type']);
  });
});

describe('auth fields of the wrong type (S-9)', () => {
  it.each([['object', { a: 1 }], ['array', ['Abcdef1!']], ['number', 12345678]])('login refuses a password sent as %s', async (_n, password) => {
    expect422(await post('/auth/login', { email: 'user@example.com', password }), 'password');
  });
  it.each([['object', { length: 10 }], ['array', ['Abcdef1!', 'Abcdef1!']]])('register refuses a password sent as %s', async (_n, password) => {
    expect422(await post('/auth/register', { email: 'user@example.com', password, confirmPassword: password }), 'password');
  });
  it('register refuses a very long password and a full name that is not text', async () => {
    const long = `${STRONG}${'a'.repeat(200)}`;
    expect422(await post('/auth/register', { email: 'user@example.com', password: long, confirmPassword: long }), 'password');
    expect422(await post('/auth/register', { email: 'user@example.com', password: STRONG, confirmPassword: STRONG, fullName: { a: 1 } }), 'fullName');
    expect422(await post('/auth/register', { email: 'user@example.com', password: STRONG, confirmPassword: STRONG, fullName: 'a'.repeat(101) }), 'fullName');
  });
  it('refresh and reset refuse a token that is not text', async () => {
    expect422(await post('/auth/refresh', { refreshToken: { a: 1 } }), 'refreshToken');
    expect422(await post('/auth/reset-password', { email: 'user@example.com', token: { a: 1 }, newPassword: STRONG }), 'token');
  });
  it('logout with a token that is not text is still a logout', async () => {
    expect((await post('/auth/logout', { refreshToken: { a: 1 } })).status).toBe(200);
  });
});

describe('contact form (S-9)', () => {
  const ok = { name: 'Hà', email: 'ha@example.com', message: 'Shop có pate không?' };
  it.each([
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['a message that is too long', { message: 'a'.repeat(5001) }, 'message'],
    ['a name that is too long', { name: 'a'.repeat(101) }, 'name'],
    ['a message that is not text', { message: { a: 1 } }, 'message'],
    ['a phone that is not text', { phone: ['1'] }, 'phone'],
  ])('refuses %s', async (_n, over, path) => expect422(await post('/contact', { ...ok, ...over }), path));

  it('still answers a bot as if it worked, whatever it sends', async () => {
    expect((await post('/contact', { website_url: 'x', email: 'nope', message: { a: 1 } })).status).toBe(200);
  });
});

describe('settings (S-9)', () => {
  it('refuses ?keys= given twice', async () => {
    expect((await request(app).get('/api/v1/settings?keys=a&keys=b').set('X-Forwarded-For', freshIp())).status).toBe(422);
  });
  it.each([['a list', ['x']], ['a nested object', { hero: { a: 1 } }], ['null', { hero: null }]])('refuses %s', async (_n, settings) => {
    const res = await request(app).patch('/api/v1/settings').set('X-Forwarded-For', freshIp()).set('Authorization', `Bearer ${adminToken()}`).send({ settings });
    expect(res.status).toBe(422);
  });
});

describe('category attribute (S-9)', () => {
  it.each([['a number', 5], ['an object', { a: 1 }], ['101 characters', 'a'.repeat(101)]])('refuses a label that is %s', async (_n, attributeLabel) => {
    const res = await post('/categories/some-id/attributes', { attributeLabel }, adminToken());
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe('request body size (S-9)', () => {
  const big = 'a'.repeat(300 * 1024);
  it('is capped at 256KB for ordinary endpoints', async () => {
    expect((await post('/contact', { website_url: 'x', message: big })).status).toBe(413);
  });
  it('stays large for blog posts and campaigns, which can carry inline images', async () => {
    // Reaches the role check: the body was accepted.
    expect((await post('/blog', { title: 't', content: big }, customerToken())).status).toBe(403);
    expect((await post('/newsletter/campaigns', { subject: 's', content: big }, customerToken())).status).toBe(403);
  });
});

describe('uploads (S-5)', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0xff, 0xd9]);
  const stub = () => {
    const options: Record<string, unknown>[] = [];
    vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(((o: Record<string, unknown>, cb: UploadResponseCallback) => {
      options.push(o);
      const stream = new PassThrough();
      stream.on('finish', () => cb(undefined, { secure_url: 'https://res.cloudinary.com/test-cloud/image/upload/v1/a.jpg' } as UploadApiResponse));
      stream.resume();
      return stream;
    }) as unknown as typeof cloudinary.uploader.upload_stream);
    return options;
  };
  const upload = (url: string, token: string, buf: Buffer) =>
    request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).attach('image', buf, { filename: 'a.jpg', contentType: 'image/jpeg' });

  it('an admin file that only claims to be an image is refused before Cloudinary', async () => {
    const options = stub();
    const res = await upload('/uploads/image', adminToken(), Buffer.from('<svg onload="alert(1)"></svg>'));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    expect(options).toHaveLength(0);
  });
  it('Cloudinary is told to accept only the three formats', async () => {
    const options = stub();
    expect((await upload('/uploads/image', adminToken(), JPG)).status).toBe(201);
    expect(options[0].allowed_formats).toEqual(['jpg', 'png', 'webp']);
  });
  it('the place and device recorded in a customer photo are removed', async () => {
    const options = stub();
    expect((await upload('/reviews/images', customerToken(), JPG)).status).toBe(201);
    expect(JSON.stringify(options[0].transformation)).toContain('force_strip');
  });
});

describe('seedAdmin (S-2)', () => {
  it('refuses a database that is not on this machine', () => {
    const run = () => execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/seedAdmin.ts'], {
      env: { ...process.env, DATABASE_URL: 'postgresql://u:p@db.example.invalid:5432/postgres' }, stdio: 'pipe', timeout: 30_000,
    });
    expect(run).toThrow(/Refusing to seed/);
  }, 40_000);
});

describe('tokens and secrets (S-17)', () => {
  it('accepts only HS256, the algorithm this server signs with', () => {
    const secret = process.env.JWT_ACCESS_SECRET as string;
    expect(() => verifyAccessToken(jwt.sign({ sub: 'u', role: 'admin' }, secret, { algorithm: 'HS512' }))).toThrow(/algorithm/);
  });

  const LONG = 'x'.repeat(32);
  const FULL = Object.fromEntries(['PUBLIC_SITE_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM', 'DATABASE_URL', 'FRONTEND_URLS',
    'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'].map((k) => [k, 'v']));
  const env = { ...FULL, NODE_ENV: 'production', JWT_ACCESS_SECRET: LONG, INTERNAL_API_SECRET: LONG } as NodeJS.ProcessEnv;
  it.each(['JWT_ACCESS_SECRET', 'INTERNAL_API_SECRET'])('production refuses a short %s without printing it', (name) => {
    expect(() => assertProductionConfig(env)).not.toThrow();
    const start = () => assertProductionConfig({ ...env, [name]: 'short-but-secret' });
    expect(start).toThrow(new RegExp(`${name}.*32`));
    expect(start).not.toThrow(/short-but-secret/);
  });
});

describe('campaign email styles (S-14)', () => {
  it('drops inline styles typed as raw HTML on every tag', () => {
    const html = markdownToEmailHtml('<strong style="position:fixed;top:0">a</strong> <em style="color:red">b</em>\n\n<p style="display:none">c</p>', 'https://shop.example');
    expect(html).not.toMatch(/position:fixed|color:red|display:none/);
    expect(html).toContain('<strong>a</strong>');
  });
});

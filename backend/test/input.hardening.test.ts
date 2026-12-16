// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử tăng cường bảo mật đầu vào (Input Hardening — Audit 2026-12-13, đợt 2).
 * Bộ test này KHÔNG dùng cơ sở dữ liệu thật: mọi dữ liệu xấu/độc hại phải bị chặn ngay ở tầng
 * middleware/validation trước khi chạm tới Prisma; nếu trả về 500 nghĩa là dữ liệu xấu đã lọt qua.
 *
 * Các hạng mục được kiểm tra:
 * - S-6: Phản hồi lỗi validation không bao giờ phản chiếu lại giá trị người dùng nhập (đặc biệt là mật khẩu).
 * - S-9: Chặn dữ liệu sai kiểu (object/array/number thay vì string), quá độ dài, query trùng lặp, giới hạn body size.
 * - S-5: Chặn file ảnh giả mạo trước khi gửi lên Cloudinary, ép allowed_formats và xóa metadata EXIF (force_strip).
 * - S-2: Script seedAdmin từ chối chạy trên database không nằm ở máy local.
 * - S-17: JWT chỉ chấp nhận thuật toán HS256; môi trường production từ chối secret quá ngắn và không in secret ra lỗi.
 * - S-14: Loại bỏ inline style trong HTML thô của email chiến dịch newsletter.
 */
import { execFileSync } from 'child_process';
import { PassThrough } from 'stream';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  v2 as cloudinary,
  type UploadApiResponse,
  type UploadResponseCallback,
} from 'cloudinary';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../app';
import { assertProductionConfig } from '../config/env';
import { verifyAccessToken } from '../services/jwt.service';
import { markdownToEmailHtml } from '../services/newsletterEmail.service';
import { freshIp } from './helpers';
import { adminToken, customerToken } from './helpers/tokens';

// Mật khẩu mạnh mẫu đạt đủ điều kiện validation để dùng lại trong các case test.
const STRONG = 'Abcdef1!';

// Helper gửi POST tới /api/v1<url> với IP ngẫu nhiên mới (tránh dính rate limit) và Bearer token tùy chọn.
const post = (url: string, body: object, token?: string) => {
  const req = request(app)
    .post(`/api/v1${url}`)
    .set('X-Forwarded-For', freshIp());
  return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
};

// Helper kiểm tra nhanh phản hồi lỗi validation chuẩn HTTP 422 (VALIDATION_ERROR)
// và tùy chọn kiểm tra trường (path) bị báo lỗi có nằm trong danh sách details hay không.
const expect422 = (res: request.Response, path?: string) => {
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe('VALIDATION_ERROR');
  if (path) {
    expect(
      (res.body.error.details as { path: string }[]).map((d) => d.path),
    ).toContain(path);
  }
};

// Nhóm S-6: Đảm bảo phản hồi lỗi validation không làm lộ lại giá trị nhạy cảm người dùng đã gửi lên.
describe('validation errors (S-6)', () => {
  // Bối cảnh: gửi yêu cầu đăng ký với mật khẩu không đạt chuẩn và confirmPassword không khớp.
  // Kỳ vọng: trả về 422 cho trường password, body phản hồi tuyệt đối không chứa lại chuỗi mật khẩu đã gửi,
  // và mỗi phần tử trong error.details chỉ chứa đúng 4 key an toàn (không có field 'value').
  it('never send back what was typed, passwords above all', async () => {
    const res = await post('/auth/register', {
      email: 'user@example.com',
      password: 'Hunter2hunter2',
      confirmPassword: 'Other-Secret-9!',
    });

    expect422(res, 'password');
    expect(JSON.stringify(res.body)).not.toMatch(/Hunter2|Other-Secret/);
    for (const d of res.body.error.details)
      expect(Object.keys(d).sort()).toEqual(['location', 'msg', 'path', 'type']);
  });
});

// Nhóm S-9: Kiểm tra các endpoint xác thực (auth) chặn dữ liệu sai kiểu hoặc vượt độ dài quy định.
describe('auth fields of the wrong type (S-9)', () => {
  // Bối cảnh: gửi password trong /auth/login dưới dạng object, array hoặc number thay vì string.
  // Kỳ vọng: từ chối với mã 422 và báo lỗi đúng trường password.
  it.each([
    ['object', { a: 1 }],
    ['array', ['Abcdef1!']],
    ['number', 12345678],
  ])('login refuses a password sent as %s', async (_n, password) => {
    expect422(
      await post('/auth/login', { email: 'user@example.com', password }),
      'password',
    );
  });

  // Bối cảnh: gửi password trong /auth/register dưới dạng object (nhái thuộc tính length) hoặc array.
  // Kỳ vọng: từ chối với mã 422 cho trường password trước khi vào logic hash mật khẩu.
  it.each([
    ['object', { length: 10 }],
    ['array', ['Abcdef1!', 'Abcdef1!']],
  ])('register refuses a password sent as %s', async (_n, password) => {
    expect422(
      await post('/auth/register', {
        email: 'user@example.com',
        password,
        confirmPassword: password,
      }),
      'password',
    );
  });

  // Bối cảnh: đăng ký với mật khẩu quá dài (tránh DoS bcrypt/hashing), fullName là object, hoặc fullName > 100 ký tự.
  // Kỳ vọng: cả 3 trường hợp đều bị từ chối với 422 và chỉ rõ trường bị lỗi tương ứng.
  it('register refuses a very long password and a full name that is not text', async () => {
    const long = `${STRONG}${'a'.repeat(200)}`;
    expect422(
      await post('/auth/register', {
        email: 'user@example.com',
        password: long,
        confirmPassword: long,
      }),
      'password',
    );
    expect422(
      await post('/auth/register', {
        email: 'user@example.com',
        password: STRONG,
        confirmPassword: STRONG,
        fullName: { a: 1 },
      }),
      'fullName',
    );
    expect422(
      await post('/auth/register', {
        email: 'user@example.com',
        password: STRONG,
        confirmPassword: STRONG,
        fullName: 'a'.repeat(101),
      }),
      'fullName',
    );
  });

  // Bối cảnh: gọi /auth/refresh và /auth/reset-password với token truyền vào là object thay vì chuỗi.
  // Kỳ vọng: trả về 422 đúng tại trường refreshToken / token.
  it('refresh and reset refuse a token that is not text', async () => {
    expect422(await post('/auth/refresh', { refreshToken: { a: 1 } }), 'refreshToken');
    expect422(
      await post('/auth/reset-password', {
        email: 'user@example.com',
        token: { a: 1 },
        newPassword: STRONG,
      }),
      'token',
    );
  });

  // Bối cảnh: gọi /auth/logout với refreshToken không phải chuỗi.
  // Kỳ vọng: vẫn trả về 200 an toàn (logout idempotent, xóa cookie/session mà không làm crash server).
  it('logout with a token that is not text is still a logout', async () => {
    expect((await post('/auth/logout', { refreshToken: { a: 1 } })).status).toBe(200);
  });
});

// Nhóm S-9: Kiểm tra validation đầu vào và cơ chế honeypot chống bot của form liên hệ (/contact).
describe('contact form (S-9)', () => {
  // Dữ liệu liên hệ hợp lệ làm nền để ghi đè từng trường xấu trong bảng test.
  const ok = { name: 'Hà', email: 'ha@example.com', message: 'Shop có pate không?' };

  // Bối cảnh: gửi form liên hệ với email sai định dạng, message/name vượt giới hạn ký tự, hoặc sai kiểu dữ liệu.
  // Kỳ vọng: từ chối bằng HTTP 422 và chỉ rõ trường sai.
  it.each([
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['a message that is too long', { message: 'a'.repeat(5001) }, 'message'],
    ['a name that is too long', { name: 'a'.repeat(101) }, 'name'],
    ['a message that is not text', { message: { a: 1 } }, 'message'],
    ['a phone that is not text', { phone: ['1'] }, 'phone'],
  ])('refuses %s', async (_n, over, path) =>
    expect422(await post('/contact', { ...ok, ...over }), path),
  );

  // Bối cảnh: bot điền vào trường bẫy ẩn (honeypot `website_url`) dù dữ liệu còn lại sai định dạng/sai kiểu.
  // Kỳ vọng: vẫn trả về HTTP 200 giả vờ thành công để không cho bot biết bị phát hiện (và bỏ qua việc lưu/gửi mail).
  it('still answers a bot as if it worked, whatever it sends', async () => {
    expect(
      (await post('/contact', { website_url: 'x', email: 'nope', message: { a: 1 } })).status,
    ).toBe(200);
  });
});

// Nhóm S-9: Kiểm tra endpoint cấu hình hệ thống (/settings) chống HTTP Parameter Pollution và cấu trúc JSON sai.
describe('settings (S-9)', () => {
  // Bối cảnh: gửi GET /settings với tham số `keys` lặp lại 2 lần (`?keys=a&keys=b` khiến Express parse thành mảng).
  // Kỳ vọng: bị chặn trả về 422 thay vì gây lỗi xử lý chuỗi bên dưới.
  it('refuses ?keys= given twice', async () => {
    expect(
      (
        await request(app)
          .get('/api/v1/settings?keys=a&keys=b')
          .set('X-Forwarded-For', freshIp())
      ).status,
    ).toBe(422);
  });

  // Bối cảnh: admin gửi PATCH /settings với payload settings là mảng, object lồng nhau hoặc giá trị null.
  // Kỳ vọng: chỉ chấp nhận map phẳng key -> string, các dạng sai đều bị từ chối với 422.
  it.each([
    ['a list', ['x']],
    ['a nested object', { hero: { a: 1 } }],
    ['null', { hero: null }],
  ])('refuses %s', async (_n, settings) => {
    const res = await request(app)
      .patch('/api/v1/settings')
      .set('X-Forwarded-For', freshIp())
      .set('Authorization', `Bearer ${adminToken()}`)
      .send({ settings });
    expect(res.status).toBe(422);
  });
});

// Nhóm S-9: Kiểm tra validation nhãn thuộc tính danh mục (category attribute).
describe('category attribute (S-9)', () => {
  // Bối cảnh: admin tạo thuộc tính danh mục với attributeLabel là số, object hoặc dài quá 100 ký tự.
  // Kỳ vọng: bị từ chối bằng lỗi phía client (4xx, không bao giờ lọt xuống DB gây 500).
  it.each([
    ['a number', 5],
    ['an object', { a: 1 }],
    ['101 characters', 'a'.repeat(101)],
  ])('refuses a label that is %s', async (_n, attributeLabel) => {
    const res = await post(
      '/categories/some-id/attributes',
      { attributeLabel },
      adminToken(),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

// Nhóm S-9: Kiểm tra giới hạn kích thước JSON body theo từng nhóm endpoint.
describe('request body size (S-9)', () => {
  // Chuỗi dài ~300KB: vượt mức 256KB của endpoint thường nhưng nhỏ hơn mức cho phép của blog/campaign.
  const big = 'a'.repeat(300 * 1024);

  // Bối cảnh: gửi payload 300KB vào endpoint thông thường (/contact).
  // Kỳ vọng: bị chặn ngay bằng HTTP 413 Payload Too Large do giới hạn 256KB.
  it('is capped at 256KB for ordinary endpoints', async () => {
    expect((await post('/contact', { website_url: 'x', message: big })).status).toBe(413);
  });

  // Bối cảnh: gửi payload 300KB (bằng token customer) vào /blog và /newsletter/campaigns.
  // Kỳ vọng: đi qua được bước kiểm tra body size và chạm tới middleware kiểm tra quyền (trả về 403 Forbidden),
  // chứng tỏ giới hạn body cho 2 endpoint này vẫn đủ lớn cho nội dung có ảnh nhúng.
  it('stays large for blog posts and campaigns, which can carry inline images', async () => {
    // Đã đi tới bước kiểm tra quyền (role check), nghĩa là body đã được chấp nhận.
    expect(
      (await post('/blog', { title: 't', content: big }, customerToken())).status,
    ).toBe(403);
    expect(
      (
        await post('/newsletter/campaigns', { subject: 's', content: big }, customerToken())
      ).status,
    ).toBe(403);
  });
});

// Nhóm S-5: Kiểm tra quy trình upload ảnh lên Cloudinary (kiểm tra magic bytes, whitelist định dạng, xóa EXIF).
describe('uploads (S-5)', () => {
  // Khôi phục toàn bộ spy/mock của Cloudinary sau mỗi test để không ảnh hưởng lẫn nhau.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Buffer tối thiểu hợp lệ mang header JPEG (SOI + APP0 JFIF + EOI).
  const JPG = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    0x00, 0x48, 0xff, 0xd9,
  ]);

  // Helper mock hàm `cloudinary.uploader.upload_stream`:
  // ghi lại toàn bộ options mà backend truyền cho Cloudinary và trả về một PassThrough stream giả lập upload thành công.
  const stub = () => {
    const options: Record<string, unknown>[] = [];
    vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(((
      o: Record<string, unknown>,
      cb: UploadResponseCallback,
    ) => {
      options.push(o);
      const stream = new PassThrough();
      stream.on('finish', () =>
        cb(undefined, {
          secure_url: 'https://res.cloudinary.com/test-cloud/image/upload/v1/a.jpg',
        } as UploadApiResponse),
      );
      stream.resume();
      return stream;
    }) as unknown as typeof cloudinary.uploader.upload_stream);
    return options;
  };

  // Helper gửi multipart upload file ảnh (luôn giả danh filename a.jpg và Content-Type image/jpeg).
  const upload = (url: string, token: string, buf: Buffer) =>
    request(app)
      .post(`/api/v1${url}`)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', buf, { filename: 'a.jpg', contentType: 'image/jpeg' });

  // Bối cảnh: admin tải lên file SVG chứa mã XSS nhưng đổi tên thành a.jpg và khai báo MIME image/jpeg.
  // Kỳ vọng: bị chặn ngay với 422 INVALID_FILE_TYPE và hoàn toàn không gọi tới Cloudinary (options rỗng).
  it('an admin file that only claims to be an image is refused before Cloudinary', async () => {
    const options = stub();
    const res = await upload(
      '/uploads/image',
      adminToken(),
      Buffer.from('<svg onload="alert(1)"></svg>'),
    );

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    expect(options).toHaveLength(0);
  });

  // Bối cảnh: admin tải lên file ảnh JPEG hợp lệ qua /uploads/image.
  // Kỳ vọng: upload thành công (201) và options gửi cho Cloudinary phải giới hạn `allowed_formats` chỉ gồm jpg, png, webp.
  it('Cloudinary is told to accept only the three formats', async () => {
    const options = stub();

    expect((await upload('/uploads/image', adminToken(), JPG)).status).toBe(201);
    expect(options[0].allowed_formats).toEqual(['jpg', 'png', 'webp']);
  });

  // Bối cảnh: khách hàng tải ảnh đánh giá sản phẩm qua /reviews/images.
  // Kỳ vọng: upload thành công (201) và options transformation gửi Cloudinary phải có `force_strip`
  // để xóa sạch metadata EXIF (vị trí GPS, thông tin thiết bị) bảo vệ quyền riêng tư khách hàng.
  it('the place and device recorded in a customer photo are removed', async () => {
    const options = stub();

    expect((await upload('/reviews/images', customerToken(), JPG)).status).toBe(201);
    expect(JSON.stringify(options[0].transformation)).toContain('force_strip');
  });
});

// Nhóm S-2: Bảo vệ script seedAdmin khỏi nguy cơ chạy nhầm vào database production/remote.
describe('seedAdmin (S-2)', () => {
  // Bối cảnh: thực thi trực tiếp file scripts/seedAdmin.ts với biến DATABASE_URL trỏ tới host từ xa (không phải localhost).
  // Kỳ vọng: tiến trình tự dừng và ném lỗi có thông điệp khớp `/Refusing to seed/`.
  it('refuses a database that is not on this machine', () => {
    const run = () =>
      execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/seedAdmin.ts'], {
        env: {
          ...process.env,
          DATABASE_URL: 'postgresql://u:p@db.example.invalid:5432/postgres',
        },
        stdio: 'pipe',
        timeout: 30_000,
      });

    expect(run).toThrow(/Refusing to seed/);
  }, 40_000);
});

// Nhóm S-17: Tăng cường an toàn thuật toán ký JWT và kiểm tra độ dài khóa bí mật ở môi trường production.
describe('tokens and secrets (S-17)', () => {
  // Bối cảnh: tạo một JWT dùng đúng secret của server nhưng ký bằng thuật toán HS512 thay vì HS256.
  // Kỳ vọng: `verifyAccessToken` từ chối và báo lỗi liên quan đến `algorithm` (chống tấn công hạ cấp/đổi thuật toán).
  it('accepts only HS256, the algorithm this server signs with', () => {
    const secret = process.env.JWT_ACCESS_SECRET as string;

    expect(() =>
      verifyAccessToken(jwt.sign({ sub: 'u', role: 'admin' }, secret, { algorithm: 'HS512' })),
    ).toThrow(/algorithm/);
  });

  // Chuẩn bị bộ biến môi trường production đầy đủ và hợp lệ (secret đủ 32 ký tự).
  const LONG = 'x'.repeat(32);
  const FULL = Object.fromEntries(
    [
      'PUBLIC_SITE_URL',
      'SMTP_HOST',
      'SMTP_USER',
      'SMTP_PASS',
      'MAIL_FROM',
      'DATABASE_URL',
      'FRONTEND_URLS',
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ].map((k) => [k, 'v']),
  );
  const env = {
    ...FULL,
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: LONG,
    INTERNAL_API_SECRET: LONG,
  } as NodeJS.ProcessEnv;

  // Bối cảnh: chạy `assertProductionConfig` với JWT_ACCESS_SECRET hoặc INTERNAL_API_SECRET ngắn hơn 32 ký tự.
  // Kỳ vọng: bộ env chuẩn không lỗi, nhưng bộ env chứa secret ngắn sẽ ném lỗi nhắc yêu cầu 32 ký tự
  // và tuyệt đối không in giá trị secret thật ra thông báo lỗi/log.
  it.each(['JWT_ACCESS_SECRET', 'INTERNAL_API_SECRET'])(
    'production refuses a short %s without printing it',
    (name) => {
      expect(() => assertProductionConfig(env)).not.toThrow();

      const start = () => assertProductionConfig({ ...env, [name]: 'short-but-secret' });

      expect(start).toThrow(new RegExp(`${name}.*32`));
      expect(start).not.toThrow(/short-but-secret/);
    },
  );
});

// Nhóm S-14: Làm sạch HTML trong nội dung email chiến dịch newsletter.
describe('campaign email styles (S-14)', () => {
  // Bối cảnh: truyền chuỗi Markdown có chèn các thẻ HTML thô kèm thuộc tính inline `style` nguy hiểm/gây vỡ giao diện.
  // Kỳ vọng: các thuộc tính inline style bị loại bỏ hoàn toàn, trong khi thẻ định dạng hợp lệ (như <strong>a</strong>) vẫn được giữ lại.
  it('drops inline styles typed as raw HTML on every tag', () => {
    const html = markdownToEmailHtml(
      '<strong style="position:fixed;top:0">a</strong> <em style="color:red">b</em>\n\n<p style="display:none">c</p>',
      'https://shop.example',
    );

    expect(html).not.toMatch(/position:fixed|color:red|display:none/);
    expect(html).toContain('<strong>a</strong>');
  });
});

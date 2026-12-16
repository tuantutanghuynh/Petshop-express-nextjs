// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import fc from 'fast-check';
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { bearer, tokenFor, unsignedToken, freshIp } from './helpers';

/**
 * Kiểm thử các lớp bảo vệ công khai và middleware cốt lõi của API:
 * - Health check, security headers, định dạng lỗi 404 chuẩn.
 * - Xác thực JWT (401) và phân quyền theo vai trò (403).
 * - Validation dữ liệu đầu vào độc hại, JSON hỏng, payload vượt giới hạn 10MB.
 * - Chính sách CORS và header chống công cụ tìm kiếm lập chỉ mục (noindex).
 *
 * Mọi request trong file này đều bị chặn ngay ở tầng middleware trước khi
 * chạm tới controller hay truy vấn Prisma, nên chạy an toàn không cần database.
 */

// Biểu thức phát hiện thông tin nhạy cảm bị rò rỉ trong nội dung lỗi trả về
const LEAK = /prisma|stack|node_modules|at \w+ \(/i;

// Danh sách các endpoint yêu cầu phải đăng nhập (có JWT hợp lệ)
const PROTECTED: [string, string][] = [
  ['get', '/api/v1/auth/me'],
  ['get', '/api/v1/orders'],
  ['post', '/api/v1/orders'],
  ['get', '/api/v1/blog/admin/list'],
  ['post', '/api/v1/blog'],
  ['delete', '/api/v1/blog/some-id'],
  ['post', '/api/v1/uploads/image'],
  ['get', '/api/v1/contact/admin/list'],
];

// Danh sách các endpoint chỉ dành riêng cho tài khoản vai trò admin
const ADMIN_ONLY: [string, string][] = [
  ['get', '/api/v1/blog/admin/list'],
  ['post', '/api/v1/blog'],
  ['delete', '/api/v1/blog/some-id'],
  ['post', '/api/v1/uploads/image'],
  ['get', '/api/v1/contact/admin/list'],
];

type Method = 'get' | 'post' | 'delete';

// Helper gửi HTTP request nhanh theo method và URL cho các test chạy theo bảng
const call = (method: string, url: string) =>
  request(app)[method as Method](url);

// Nhóm test mức cơ bản: kiểm tra sức khoẻ server, header bảo mật và xử lý route không tồn tại
describe('level 0 - basics', () => {
  // Không truyền token → gọi GET /health → trả về 200 cùng payload { status: 'ok' }
  it('answers the health probe without credentials', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  // Gọi GET /health → kiểm tra helmet đã gắn X-Content-Type-Options và ẩn X-Powered-By
  it('sets standard security headers', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  // Đường dẫn không tồn tại → gọi GET → trả về 404 theo envelope chuẩn và không lộ thông tin nội bộ
  it('turns an unknown URL into the standard error envelope', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      data: null,
      meta: null,
      error: { code: 'NOT_FOUND' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });
});

// Nhóm test xác thực (Authentication): chặn mọi request thiếu token hoặc mang token không hợp lệ
describe('level 3 - authentication', () => {
  // Không gửi Authorization header → gọi từng endpoint bảo vệ → trả về 401 UNAUTHENTICATED
  it.each(PROTECTED)(
    '%s %s returns 401 without a token',
    async (method, url) => {
      const res = await call(method, url);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    },
  );

  // Header Authorization sai định dạng (sai scheme, thiếu token, rác, rỗng) → gọi /auth/me → trả về 401
  it.each([
    ['wrong scheme', 'Basic abc'],
    ['no token after Bearer', 'Bearer'],
    ['garbage token', 'Bearer not.a.jwt'],
    ['empty header', ''],
  ])('rejects an Authorization header with %s', async (_name, header) => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', header);
    expect(res.status).toBe(401);
  });

  // Token admin đã hết hạn (expiresIn: -1) → gọi /auth/me → bị từ chối với mã 401
  it('rejects an expired token', async () => {
    const expired = tokenFor('admin', { expiresIn: -1 });
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set(bearer(expired));
    expect(res.status).toBe(401);
  });

  // Token giả mạo ký bằng secret khác → gọi API admin → bị từ chối với mã 401
  it('rejects a token signed with the wrong secret', async () => {
    const forged = jwt.sign(
      { sub: 'user-1', role: 'admin' },
      'some-other-secret',
    );
    const res = await request(app)
      .get('/api/v1/blog/admin/list')
      .set(bearer(forged));
    expect(res.status).toBe(401);
  });

  // Dùng refresh token (ký bằng JWT_REFRESH_SALT) thay cho access token → gọi API admin → trả về 401
  it('rejects a refresh-secret token used as an access token', async () => {
    const refresh = jwt.sign(
      { sub: 'user-1', role: 'admin' },
      process.env.JWT_REFRESH_SALT as string,
    );
    const res = await request(app)
      .get('/api/v1/blog/admin/list')
      .set(bearer(refresh));
    expect(res.status).toBe(401);
  });

  // Token không chữ ký (alg=none) tự nhận vai trò admin → gọi API admin → bị chặn với mã 401
  it('rejects an unsigned alg=none token claiming to be admin', async () => {
    const res = await request(app)
      .get('/api/v1/blog/admin/list')
      .set(bearer(unsignedToken('admin')));
    expect(res.status).toBe(401);
  });

  // Property-based test bằng fast-check: sinh 50 chuỗi ngẫu nhiên làm Bearer token → luôn trả 401, không bao giờ lỗi 5xx
  it('never answers 5xx for arbitrary bearer strings (property)', async () => {
    await fc.assert(
      // Lọc bỏ ký tự xuống dòng và null vì Node HTTP header không cho phép chúng
      fc.asyncProperty(
        fc.string({ maxLength: 200 }).filter((s) => !/[\r\n\0]/.test(s)),
        async (junk) => {
          const res = await request(app)
            .get('/api/v1/auth/me')
            .set('Authorization', `Bearer ${junk}`);
          return res.status === 401;
        },
      ),
      // Cố định seed = 42 để kết quả kiểm thử có thể tái lập khi phát hiện lỗi
      { numRuns: 50, seed: 42 },
    );
  });
});

// Nhóm test phân quyền (Authorization) và điều kiện header bắt buộc theo thương hiệu
describe('level 3 - authorization', () => {
  // Dùng token vai trò customer → gọi các endpoint chỉ cho admin → trả về 403 FORBIDDEN
  it.each(ADMIN_ONLY)(
    '%s %s returns 403 for a customer token',
    async (method, url) => {
      const res = await call(method, url).set(bearer(tokenFor('customer')));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    },
  );

  // Customer đã đăng nhập nhưng thiếu header thương hiệu → gọi /orders → trả về 400 BRAND_REQUIRED trước khi truy vấn DB
  it('asks order endpoints for a brand header before touching the database', async () => {
    const res = await request(app)
      .get('/api/v1/orders')
      .set(bearer(tokenFor('customer')));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BRAND_REQUIRED');
  });
});

// Nhóm test kiểm tra dữ liệu đầu vào (validation), payload độc hại và giới hạn kích thước request
describe('levels 1, 2, 8, 9 - input validation and hostile input', () => {
  // Mật khẩu mạnh hợp lệ dùng để kiểm tra các trường hợp sai ở field khác
  const strong = 'Abcdef1!';

  // Các body đăng nhập không hợp lệ / chứa payload tấn công (SQLi, XSS, path traversal...) → trả 422 và không lộ lỗi nội bộ
  it.each([
    ['empty body', {}],
    ['empty strings', { email: '', password: '' }],
    ['not an email', { email: 'abc', password: 'x' }],
    ['SQL injection', { email: "' OR 1=1 --", password: 'x' }],
    ['XSS', { email: '<script>alert(1)</script>', password: 'x' }],
    ['path traversal', { email: '../../etc/passwd', password: 'x' }],
    ['accented local part', { email: 'Nguyễn Thị Ánh@example.com', password: 'x' }],
    ['whitespace only', { email: '   ', password: '   ' }],
  ])('login rejects %s before reaching the database', async (_name, body) => {
    // Gắn X-Forwarded-For mới cho mỗi case để tránh đụng rate-limit dùng chung IP
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', freshIp())
      .send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });

  // Mật khẩu yếu (thiếu độ dài, chữ hoa, chữ thường, chữ số hoặc ký tự đặc biệt) → gửi POST /register → trả về 422
  it.each([
    ['too short', 'Ab1!'],
    ['no uppercase', 'abcdef1!'],
    ['no lowercase', 'ABCDEF1!'],
    ['no digit', 'Abcdefg!'],
    ['no special character', 'Abcdefg1'],
  ])('register rejects a password that is %s', async (_name, password) => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', freshIp())
      .send({ email: 'a@example.com', password, confirmPassword: password });
    expect(res.status).toBe(422);
  });

  // Mật khẩu mạnh nhưng confirmPassword không khớp → gửi POST /register → trả về 422
  it('register rejects a mismatched confirmPassword', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', freshIp())
      .send({
        email: 'a@example.com',
        password: strong,
        confirmPassword: 'Different1!',
      });
    expect(res.status).toBe(422);
  });

  // Admin gửi body rỗng khi tạo bài viết → trả về 422 kèm tối thiểu 3 lỗi chi tiết (title, slug, content)
  it('creating a blog post rejects an empty body for an admin', async () => {
    const res = await request(app)
      .post('/api/v1/blog')
      .set(bearer(tokenFor('admin')))
      .send({});
    expect(res.status).toBe(422);
    expect(res.body.error.details.length).toBeGreaterThanOrEqual(3);
  });

  // Admin gửi trạng thái bài viết không nằm trong danh sách cho phép ('hacked') → trả về 422
  it('creating a blog post rejects an unknown status value', async () => {
    const res = await request(app)
      .post('/api/v1/blog')
      .set(bearer(tokenFor('admin')))
      .send({ title: 't', slug: 's', content: 'c', status: 'hacked' });
    expect(res.status).toBe(422);
  });

  // Gửi chuỗi JSON bị hỏng cú pháp tới /auth/login → parser xử lý trả 400 (không crash 500) và không rò rỉ stack trace
  it('answers 400, not 500, for malformed JSON', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });

  // Gửi payload ~11MB vượt giới hạn 10MB → trả về 413 Payload Too Large thay vì 500
  it('answers 413, not 500, for a body over the 10mb limit', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({
          email: 'a@example.com',
          password: 'x'.repeat(11 * 1024 * 1024),
        }),
      );
    expect(res.status).toBe(413);
  });
});

// Nhóm test chính sách CORS: chỉ cho phép các origin hợp lệ truy cập chéo miền
describe('level 8 - cross-origin access', () => {
  // Gửi Origin từ domain lạ → gọi GET /health → không trả về header Access-Control-Allow-Origin
  it('does not grant CORS to an unknown origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  // Gửi Origin từ subdomain *.vercel.app bất kỳ của kẻ tấn công → không cấp quyền CORS
  it('does not grant credentialed CORS to an arbitrary *.vercel.app origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://attacker-site.vercel.app');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  // Gửi Origin frontend được cấu hình (http://localhost:3000) → cấp đúng Access-Control-Allow-Origin
  it('grants CORS to the configured frontend origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'http://localhost:3000');
    expect(res.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
  });
});

// Nhóm test ngăn công cụ tìm kiếm lập chỉ mục các endpoint API
describe('level 8 - search engine exposure', () => {
  // Gọi một đường dẫn dưới /api/v1 → kiểm tra header X-Robots-Tag luôn chứa noindex
  it('marks API responses noindex', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.headers['x-robots-tag']).toMatch(/noindex/);
  });
});

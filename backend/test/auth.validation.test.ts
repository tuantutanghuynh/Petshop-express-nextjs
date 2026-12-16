// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { freshIp } from './helpers';

/**
 * Kiểm thử tầng validation (express-validator) cho toàn bộ endpoint xác thực:
 * - Đăng ký tài khoản (`POST /api/v1/auth/register`)
 * - Đăng nhập (`POST /api/v1/auth/login`)
 * - Làm mới token (`POST /api/v1/auth/refresh`)
 * - Yêu cầu và thực hiện đặt lại mật khẩu (`request-password-reset`, `reset-password`)
 *
 * Mọi kịch bản đều bị chặn trước khi vào controller hay database, đảm bảo
 * dữ liệu sai hoặc độc hại luôn trả về mã 422 theo cấu trúc chuẩn và không lộ lỗi nội bộ.
 */

// Mật khẩu mẫu hợp lệ (đủ độ dài, chữ hoa, chữ thường, số và ký tự đặc biệt)
const STRONG = 'Abcdef1!';

// Tập đầu vào xấu/độc hại (chuỗi rỗng, quá dài, SQLi, XSS, sai kiểu dữ liệu...) để test trường email
const hostile: Array<[string, unknown]> = [
  ['empty string', ''],
  ['whitespace only', '   '],
  ['10,000 characters', 'a'.repeat(10_000)],
  ['SQL injection', "' OR 1=1 --"],
  ['XSS payload', '<script>alert(1)</script>'],
  ['path traversal', '../../etc/passwd'],
  ['emoji', '😀😀😀'],
  ['null', null],
  ['array', ['a@b.com']],
  ['object', { $ne: null }],
  ['number', 12345],
];

// Helper kiểm tra phản hồi lỗi 422 chuẩn: đúng mã VALIDATION_ERROR, có mảng details và không rò rỉ stack/Prisma
const expectValidationError = (res: request.Response) => {
  expect(res.status).toBe(422);
  expect(res.body).toMatchObject({
    data: null,
    error: { code: 'VALIDATION_ERROR' },
  });
  expect(Array.isArray(res.body.error.details)).toBe(true);
  expect(JSON.stringify(res.body)).not.toMatch(/prisma|stack|node_modules/i);
};

// Nhóm test kiểm tra dữ liệu đầu vào cho API đăng ký tài khoản
describe('POST /api/v1/auth/register validation', () => {
  // Email không hợp lệ hoặc độc hại + mật khẩu mạnh → gửi POST /register → bị chặn với lỗi 422
  it.each(hostile)('rejects %s as the email', async (_name, email) => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', freshIp())
      .send({ email, password: STRONG, confirmPassword: STRONG });
    expectValidationError(res);
  });

  // Email hợp lệ + mật khẩu không đạt yêu cầu bảo mật (quá ngắn, thiếu loại ký tự, rỗng) → trả về 422
  it.each([
    ['too short', 'Ab1!'],
    ['no uppercase', 'abcdef1!'],
    ['no lowercase', 'ABCDEF1!'],
    ['no digit', 'Abcdefg!'],
    ['no special character', 'Abcdefg1'],
    ['empty', ''],
  ])('rejects a password that is %s', async (_name, password) => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', freshIp())
      .send({ email: 'user@example.com', password, confirmPassword: password });
    expectValidationError(res);
  });

  // Mật khẩu hợp lệ nhưng confirmPassword khác với password → gửi POST /register → trả về 422
  it('rejects a mismatching confirmPassword', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', freshIp())
      .send({
        email: 'user@example.com',
        password: STRONG,
        confirmPassword: 'Different1!',
      });
    expectValidationError(res);
  });

  // Body rỗng {} thiếu toàn bộ trường bắt buộc → gửi POST /register → trả về 422
  it('rejects an empty body', async () => {
    expectValidationError(
      await request(app)
        .post('/api/v1/auth/register')
        .set('X-Forwarded-For', freshIp())
        .send({}),
    );
  });
});

// Nhóm test kiểm tra dữ liệu đầu vào cho API đăng nhập
describe('POST /api/v1/auth/login validation', () => {
  // Email xấu hoặc độc hại → gửi POST /login → bị validator chặn và trả về 422
  it.each(hostile)('rejects %s as the email', async (_name, email) => {
    expectValidationError(
      await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', freshIp())
        .send({ email, password: 'x' }),
    );
  });

  // Có email hợp lệ nhưng thiếu trường password → gửi POST /login → trả về 422
  it('rejects a missing password', async () => {
    expectValidationError(
      await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', freshIp())
        .send({ email: 'user@example.com' }),
    );
  });
});

// Nhóm test kiểm tra dữ liệu đầu vào cho API làm mới token và luồng quên/đặt lại mật khẩu
describe('POST /api/v1/auth/refresh and password reset validation', () => {
  // refreshToken rỗng, null hoặc undefined → gửi POST /refresh → trả về 422
  it.each([[''], [null], [undefined]])(
    'rejects refreshToken=%s',
    async (refreshToken) => {
      expectValidationError(
        await request(app).post('/api/v1/auth/refresh').send({ refreshToken }),
      );
    },
  );

  // Email không hợp lệ/độc hại khi xác nhận đặt lại mật khẩu → gửi POST /reset-password → trả về 422
  it.each(hostile)(
    'rejects %s as the reset-password email',
    async (_name, email) => {
      const res = await request(app)
        .post('/api/v1/auth/reset-password')
        .set('X-Forwarded-For', freshIp())
        .send({ email, token: 't', newPassword: STRONG });
      expectValidationError(res);
    },
  );

  // Email và token hợp lệ nhưng newPassword yếu ('weak') → gửi POST /reset-password → trả về 422
  it('rejects a weak new password on reset', async () => {
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .set('X-Forwarded-For', freshIp())
      .send({ email: 'user@example.com', token: 't', newPassword: 'weak' });
    expectValidationError(res);
  });

  // Email không hợp lệ/độc hại khi yêu cầu gửi mail đặt lại mật khẩu → gửi POST /request-password-reset → trả về 422
  it.each(hostile)(
    'rejects %s as the request-password-reset email',
    async (_name, email) => {
      expectValidationError(
        await request(app)
          .post('/api/v1/auth/request-password-reset')
          .set('X-Forwarded-For', freshIp())
          .send({ email }),
      );
    },
  );
});

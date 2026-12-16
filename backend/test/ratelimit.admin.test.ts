// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử phân bổ hạn mức tốc độ (rate limit) toàn cục giữa admin và người dùng thường (ADR-019).
 * Quy tắc: token admin đã xác thực chữ ký hợp lệ được hưởng hạn mức cao (`ADMIN_API_RATE_LIMIT`)
 * để chủ cửa hàng nhập liệu hàng loạt; mọi đối tượng khác (khách hàng, khách vãng lai, token giả
 * mạo hoặc đã hết hạn) chỉ nhận hạn mức thường (`API_RATE_LIMIT`).
 */
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN_API_RATE_LIMIT, API_RATE_LIMIT } from '../constants/rateLimit';
import { apiRateLimitFor } from '../middlewares/rateLimitKeys';

// Secret ký JWT access token của môi trường test
const SECRET = process.env.JWT_ACCESS_SECRET as string;

// Hàm tạo nhanh JWT token theo vai trò, secret và thời hạn tùy chọn
const sign = (
  role: string,
  secret = SECRET,
  expiresIn: jwt.SignOptions['expiresIn'] = '15m',
) => jwt.sign({ sub: `u-${role}`, role }, secret, { expiresIn });

// Hàm tạo đối tượng Request giả lập chỉ chứa header Authorization để truyền vào unit test
const req = (token?: string) =>
  ({
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }) as unknown as Request;

// Nhóm unit test kiểm tra hàm `apiRateLimitFor` tính hạn mức cho từng loại người gọi
describe('apiRateLimitFor — allowance per caller', () => {
  // Đầu vào: request chứa JWT token vai trò admin ký đúng secret và còn hạn
  // Hành động: gọi apiRateLimitFor
  // Kỳ vọng: trả về hạn mức dành riêng cho admin (ADMIN_API_RATE_LIMIT)
  it('gives a verified admin token the admin allowance', () => {
    expect(apiRateLimitFor(req(sign('admin')))).toBe(ADMIN_API_RATE_LIMIT);
  });

  // Đầu vào: token khách hàng, token admin ký sai secret, token admin đã hết hạn, hoặc không có token
  // Hành động: gọi apiRateLimitFor với từng request giả lập
  // Kỳ vọng: đều chỉ nhận hạn mức mặc định thông thường (API_RATE_LIMIT)
  it.each([
    ['a customer token', () => req(sign('customer'))],
    ['an admin token signed with another secret', () => req(sign('admin', 'not-the-secret'))],
    ['an expired admin token', () => req(sign('admin', SECRET, '-1s'))],
    ['no token', () => req()],
  ])('gives %s the normal allowance', (_label, make) => {
    expect(apiRateLimitFor(make())).toBe(API_RATE_LIMIT);
  });
});

// Tải lại hoàn toàn module app (kèm bộ đếm rate limit lưu trong RAM mới tinh) cho từng kịch bản test.
// Việc gọi vào route không tồn tại không tốn xử lý DB: limiter vẫn đếm bình thường và handler trả 404.
async function freshApp() {
  vi.resetModules();
  const { default: app } = await import('../app');
  return app;
}

// Gửi liên tiếp `n` request từ một IP và token cố định tới route /api/v1/unknown, trả về mảng HTTP status
async function burst(n: number, ip: string, token: string) {
  const app = await freshApp();
  const statuses: number[] = [];

  for (let i = 0; i < n; i += 1) {
    statuses.push(
      (
        await request(app)
          .get('/api/v1/unknown')
          .set({ 'X-Forwarded-For': ip, Authorization: `Bearer ${token}` })
      ).status,
    );
  }

  return statuses;
}

// Nhóm kiểm thử tích hợp hành vi thực tế của global API limiter khi bắn vượt ngưỡng thường 1 request
describe('global API limiter — allowance in practice', () => {
  // Đầu vào: token vai trò customer hợp lệ
  // Hành động: gửi liên tiếp (API_RATE_LIMIT + 1) request từ cùng một IP
  // Kỳ vọng: request vượt ngưỡng (chỉ số API_RATE_LIMIT) bị chặn với mã 429 Too Many Requests
  it('stops a customer at the normal allowance', async () => {
    expect(
      (await burst(API_RATE_LIMIT + 1, '203.0.113.31', sign('customer')))[API_RATE_LIMIT],
    ).toBe(429);
  });

  // Đầu vào: token vai trò admin hợp lệ
  // Hành động: gửi liên tiếp (API_RATE_LIMIT + 1) request từ cùng một IP
  // Kỳ vọng: vượt qua ngưỡng thường mà không bị chặn 429 (nhận 404 từ route không tồn tại)
  it('lets an admin go past the normal allowance', async () => {
    expect(
      (await burst(API_RATE_LIMIT + 1, '203.0.113.32', sign('admin')))[API_RATE_LIMIT],
    ).toBe(404);
  });

  // Đầu vào: token mang role admin nhưng bị giả mạo chữ ký (ký bằng secret sai)
  // Hành động: gửi liên tiếp (API_RATE_LIMIT + 1) request từ cùng một IP
  // Kỳ vọng: không được hưởng hạn mức admin, bị chặn 429 ngay khi vượt ngưỡng thường
  it('does not give the admin allowance to a forged admin token', async () => {
    expect(
      (
        await burst(
          API_RATE_LIMIT + 1,
          '203.0.113.33',
          sign('admin', 'not-the-secret'),
        )
      )[API_RATE_LIMIT],
    ).toBe(429);
  });
});

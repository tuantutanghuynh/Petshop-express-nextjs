// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử giới hạn tốc độ (rate limit) chặt cho các API xác thực và form liên hệ qua Next.js BFF.
 * Các endpoint đăng nhập, đăng ký và yêu cầu đặt lại mật khẩu bị giới hạn 10 lần / 15 phút mỗi IP
 * để chặn tấn công dò mật khẩu (brute-force).
 * Dữ liệu gửi lên cố tình sai validation (422) hoặc dùng honeypot để chạy không cần database:
 * middleware rate limit luôn phải đếm trước khi chạy validation, giống hệt tình huống tấn công thực tế.
 */
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

// Giá trị secret nội bộ giả lập dùng để xác thực request chuyển tiếp từ Next.js BFF
const SECRET = 'internal_test_secret_value_0123456789';

// Khởi tạo lại module app sạch hoàn toàn kèm biến môi trường INTERNAL_API_SECRET để reset bộ đếm limiter
async function freshApp() {
  vi.resetModules();
  vi.stubEnv('INTERNAL_API_SECRET', SECRET);
  const { default: app } = await import('../app');
  return app;
}

// Payload cố tình không hợp lệ để chạm tới lớp validation (422) mà không cần truy vấn database
const badLogin = { email: 'not-an-email', password: '' };

// Nhóm kiểm thử rate limit cho các endpoint xác thực (login, register, request-password-reset)
describe('auth rate limit', () => {
  // Đầu vào: 10 request sai validation đầu tiên + request thứ 11 từ cùng một IP
  // Hành động: gửi lần lượt tới /login, /register và /request-password-reset
  // Kỳ vọng: 10 lần đầu đều đi qua limiter và báo 422; lần thứ 11 bị chặn 429 đúng định dạng envelope chuẩn
  it.each([
    '/api/v1/auth/login',
    '/api/v1/auth/register',
    '/api/v1/auth/request-password-reset',
  ])(
    '%s allows 10 attempts per IP, then answers 429 in the standard envelope',
    async (path) => {
      const app = await freshApp();
      const statuses: number[] = [];

      // Gửi 10 lần thử đầu tiên trong hạn mức cho phép
      for (let i = 0; i < 10; i += 1)
        statuses.push(
          (
            await request(app)
              .post(path)
              .set('X-Forwarded-For', '203.0.113.80')
              .send(badLogin)
          ).status,
        );
      expect(statuses.every((s) => s === 422)).toBe(true);

      // Lần thử thứ 11 vượt giới hạn phải bị chặn 429 kèm mã RATE_LIMITED
      const blocked = await request(app)
        .post(path)
        .set('X-Forwarded-For', '203.0.113.80')
        .send(badLogin);

      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({
        data: null,
        error: { code: 'RATE_LIMITED' },
      });
    },
  );

  // Đầu vào: các request chuyển tiếp qua Next.js BFF (cùng X-Forwarded-For là IP server BFF,
  // có X-Internal-Secret hợp lệ và phân biệt khách thật bằng header X-Client-IP)
  // Hành động: khách thứ nhất thử đăng nhập 11 lần, sau đó khách thứ hai gửi 1 lần qua cùng BFF
  // Kỳ vọng: chỉ khách thứ nhất bị chặn 429; khách thứ hai có IP khác không bị vạ lây (nhận 422)
  it('counts attempts forwarded by the Next.js BFF against the visitor IP, not the server IP', async () => {
    const app = await freshApp();
    const via = (ip: string) => ({
      'X-Forwarded-For': '10.0.0.10',
      'X-Internal-Secret': SECRET,
      'X-Client-IP': ip,
    });

    // Khách thứ nhất (203.0.113.81) dùng hết 10 lượt cho phép
    for (let i = 0; i < 10; i += 1)
      await request(app)
        .post('/api/v1/auth/login')
        .set(via('203.0.113.81'))
        .send(badLogin);

    // Lượt thứ 11 của khách thứ nhất bị chặn 429
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .set(via('203.0.113.81'))
          .send(badLogin)
      ).status,
    ).toBe(429);

    // Khách khác (203.0.113.82) đi qua cùng máy chủ Next.js vẫn không bị chặn
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .set(via('203.0.113.82'))
          .send(badLogin)
      ).status,
    ).toBe(422);
  });

  // Đầu vào: request gửi kèm X-Internal-Secret hợp lệ nhưng không có X-Client-IP
  // Hành động: gửi 11 request đăng nhập liên tiếp từ cùng một IP
  // Kỳ vọng: internal secret không giúp miễn trừ rate limit — request thứ 11 vẫn bị chặn 429
  it('the internal secret alone does not exempt login from the limit', async () => {
    const app = await freshApp();
    const headers = {
      'X-Forwarded-For': '10.0.0.11',
      'X-Internal-Secret': SECRET,
    };

    for (let i = 0; i < 10; i += 1)
      await request(app)
        .post('/api/v1/auth/login')
        .set(headers)
        .send(badLogin);

    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .set(headers)
          .send(badLogin)
      ).status,
    ).toBe(429);
  });
});

// Nhóm kiểm thử rate limit cho các form khách vãng lai đi qua Next.js BFF (/contact: 5 lần / 15 phút,
// /quote-requests: 10 lần / 15 phút). Nếu đếm theo req.ip sẽ gộp tất cả khách vào IP của server Next.js,
// nên bắt buộc phải tách bộ đếm theo IP thật của khách trong header X-Client-IP.
describe('visitor form limits behind the BFF', () => {
  // Đầu vào: payload honeypot (được phản hồi ngay không chạm DB) gửi qua BFF cho 2 IP khách khác nhau
  // Hành động: khách thứ nhất gửi 6 lần tới /api/v1/contact, sau đó khách thứ hai gửi 1 lần
  // Kỳ vọng: khách thứ nhất bị chặn 429 ở lần thứ 6; khách thứ hai không bị 429
  it('/contact counts each visitor separately', async () => {
    const app = await freshApp();
    const via = (ip: string) => ({
      'X-Forwarded-For': '10.0.0.12',
      'X-Internal-Secret': SECRET,
      'X-Client-IP': ip,
    });
    // Trường bẫy bot (honeypot) giúp endpoint trả về sớm mà không cần ghi database
    const honeypot = { website_url: 'bot' };

    // Khách thứ nhất (203.0.113.90) dùng hết 5 lượt gửi liên hệ
    for (let i = 0; i < 5; i += 1)
      await request(app)
        .post('/api/v1/contact')
        .set(via('203.0.113.90'))
        .send(honeypot);

    // Lượt thứ 6 của khách thứ nhất bị chặn 429
    expect(
      (
        await request(app)
          .post('/api/v1/contact')
          .set(via('203.0.113.90'))
          .send(honeypot)
      ).status,
    ).toBe(429);

    // Khách thứ hai (203.0.113.91) đi qua cùng BFF vẫn được gửi bình thường (không bị 429)
    expect(
      (
        await request(app)
          .post('/api/v1/contact')
          .set(via('203.0.113.91'))
          .send(honeypot)
      ).status,
    ).not.toBe(429);
  });
});

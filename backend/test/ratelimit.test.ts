// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';

/**
 * Kiểm thử cơ chế giới hạn tần suất request (rate limiting — HTTP 429) ở mức cơ bản:
 * - Giới hạn chặt cho form liên hệ `/api/v1/contact` (5 request / khung thời gian / IP) để chống spam.
 * - Giới hạn chung cho toàn bộ API (100 request / khung thời gian / IP) để chống quá tải.
 *
 * Ghi chú: Vitest cô lập module theo từng file test nên các bộ đếm in-memory trong `app.ts`
 * luôn bắt đầu từ 0 khi chạy file này.
 */

// Nhóm kịch bản kiểm tra ngưỡng chặn 429 của route liên hệ và toàn bộ API.
describe('rate limiting (429)', () => {
  // Bối cảnh: Một IP gửi liên tiếp các yêu cầu tới endpoint form liên hệ `/api/v1/contact`.
  // Hành động: Gửi 5 request đầu tiên rồi gửi thêm request thứ 6 (dùng trường honeypot `website_url`
  // để controller trả 200 ngay mà không cần chạm database hay gửi email).
  // Kết quả mong đợi: 5 request đầu trả về 200; request thứ 6 bị chặn với mã 429 và thông báo chứa "15 phút".
  it('limits /contact to 5 requests per window per IP', async () => {
    // `website_url` là trường bẫy bot (honeypot): controller trả 200 luôn mà không ghi DB.
    const spam = () =>
      request(app).post('/api/v1/contact').send({ website_url: 'bot' });

    // 5 lượt gửi đầu tiên trong cửa sổ thời gian phải được chấp nhận.
    for (let i = 0; i < 5; i += 1) {
      expect((await spam()).status).toBe(200);
    }

    // Lượt thứ 6 vượt ngưỡng phải bị trả lỗi 429 kèm thông điệp hiển thị cho form.
    const blocked = await spam();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toMatch(/15 phút/);
  });

  // Bối cảnh: Một IP khách ẩn danh gửi lượng lớn request vào hệ thống API.
  // Hành động: Gửi 101 request GET tới route không tồn tại `/api/v1/unknown` từ cùng một IP
  // (route 404 không tốn tài nguyên xử lý nhưng vẫn đi qua global rate limiter trước).
  // Kết quả mong đợi: Các request trong hạn mức đi qua limiter và nhận 404;
  // request thứ 101 bị chặn với mã 429 và mã lỗi `RATE_LIMIT_EXCEEDED`.
  it('limits the whole API to 100 requests per window per IP', async () => {
    // Dùng route không tồn tại để kiểm tra nhẹ: limiter đếm trước rồi mới rơi vào handler 404.
    const statuses: number[] = [];
    let last: request.Response | undefined;

    for (let i = 0; i < 101; i += 1) {
      last = await request(app)
        .get('/api/v1/unknown')
        .set('X-Forwarded-For', '203.0.113.9');
      statuses.push(last.status);
    }

    expect(statuses.slice(0, 99).every((s) => s === 404)).toBe(true);
    expect(statuses[100]).toBe(429);
    expect(last?.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử hàm đọc và chuẩn hóa cấu hình email bản tin (`parseNewsletterMail` trong `config/env`).
 *
 * Bối cảnh:
 * - Email bản tin (newsletter) sử dụng máy chủ SMTP riêng (Brevo), tách biệt hoàn toàn với
 *   email đơn hàng và đặt lại mật khẩu (theo ADR-025).
 * - Cấu hình này là tùy chọn: nếu không có host, tính năng sẽ từ chối lên lịch gửi ở production
 *   và chỉ in ra console ở môi trường development.
 * - Các giới hạn gửi (số email/ngày, kích thước batch) mặc định theo gói miễn phí của Brevo
 *   và luôn được ép (clamp) về khoảng hợp lý để tránh cấu hình sai làm hỏng luồng gửi.
 */
import { describe, expect, it } from 'vitest';
import { parseNewsletterMail } from '../config/env';

// Nhóm test quá trình phân tích biến môi trường cho SMTP bản tin.
describe('parseNewsletterMail', () => {
  // Đầu vào: object env rỗng (không khai báo host hay bất kỳ biến nào)
  // → gọi parseNewsletterMail → trả về trạng thái chưa cấu hình với port 587 và hạn mức gói miễn phí (300/ngày, batch 20).
  it('is unconfigured with no host, with free-plan defaults', () => {
    expect(parseNewsletterMail({})).toEqual({
      host: undefined,
      port: 587,
      user: undefined,
      pass: undefined,
      from: undefined,
      replyTo: undefined,
      dailyLimit: 300,
      batchSize: 20,
      publicApiUrl: undefined,
    });
  });

  // Đầu vào: đầy đủ tất cả biến môi trường của newsletter (kèm dấu '/' thừa ở cuối PUBLIC_API_URL)
  // → gọi parseNewsletterMail → đọc đúng mọi trường, chuyển số cho port/limit/batch và cắt dấu '/' cuối URL.
  it('reads every setting', () => {
    expect(
      parseNewsletterMail({
        NEWSLETTER_SMTP_HOST: 'smtp-relay.brevo.com',
        NEWSLETTER_SMTP_PORT: '2525',
        NEWSLETTER_SMTP_USER: 'u@x.test',
        NEWSLETTER_SMTP_PASS: 'p',
        NEWSLETTER_MAIL_FROM: 'Woofle & Meowcaron <news@x.test>',
        NEWSLETTER_REPLY_TO: 'shop@x.test',
        NEWSLETTER_DAILY_LIMIT: '1000',
        NEWSLETTER_BATCH_SIZE: '50',
        PUBLIC_API_URL: 'https://api.x.test/',
      }),
    ).toEqual({
      host: 'smtp-relay.brevo.com',
      port: 2525,
      user: 'u@x.test',
      pass: 'p',
      from: 'Woofle & Meowcaron <news@x.test>',
      replyTo: 'shop@x.test',
      dailyLimit: 1000,
      batchSize: 50,
      publicApiUrl: 'https://api.x.test',
    });
  });

  // Đầu vào: các giá trị biên hoặc sai định dạng cho giới hạn gửi (0, chuỗi chữ, số âm, vượt trần, số thập phân)
  // → gọi parseNewsletterMail → giá trị sai rơi về mặc định, giá trị quá lớn bị chặn ở trần (100000 / 200), số thập phân lấy phần nguyên.
  it.each([
    [{ NEWSLETTER_DAILY_LIMIT: '0' }, 300, 20],
    [{ NEWSLETTER_DAILY_LIMIT: 'abc', NEWSLETTER_BATCH_SIZE: '-5' }, 300, 20],
    [{ NEWSLETTER_DAILY_LIMIT: '999999', NEWSLETTER_BATCH_SIZE: '1000' }, 100000, 200],
    [{ NEWSLETTER_DAILY_LIMIT: '12.7', NEWSLETTER_BATCH_SIZE: '3' }, 12, 3],
  ])('clamps limits %j', (env, daily, batch) => {
    const cfg = parseNewsletterMail(env);
    expect(cfg.dailyLimit).toBe(daily);
    expect(cfg.batchSize).toBe(batch);
  });
});

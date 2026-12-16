// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử điều kiện sẵn sàng gửi chiến dịch bản tin (`assertNewsletterReady` theo ADR-025).
 * Mục đích: ở môi trường production, hệ thống tuyệt đối không được nhận lên lịch hoặc gửi thử
 * chiến dịch khi chưa cấu hình Brevo SMTP (phải trả về 409 NEWSLETTER_NOT_CONFIGURED).
 * Ở môi trường phát triển/kiểm thử (không phải production), email chỉ được in log hoặc bắt lại nên luôn cho phép.
 */
import { describe, expect, it } from 'vitest';
import { assertNewsletterReady } from '../services/newsletterCampaign.service';

// Nhóm kiểm thử hàm kiểm tra trạng thái cấu hình SMTP theo hai cờ (production, configured)
describe('assertNewsletterReady', () => {
  // Đầu vào: đang chạy ở production (true) nhưng chưa cấu hình SMTP bản tin (false)
  // Hành động: gọi assertNewsletterReady(true, false)
  // Kỳ vọng: ném lỗi có status 409 và mã lỗi NEWSLETTER_NOT_CONFIGURED
  it('refuses in production without newsletter SMTP', () => {
    expect(() => assertNewsletterReady(true, false)).toThrow(
      expect.objectContaining({
        status: 409,
        code: 'NEWSLETTER_NOT_CONFIGURED',
      }),
    );
  });

  // Đầu vào: các tổ hợp hợp lệ (production đã cấu hình SMTP, hoặc không phải production)
  // Hành động: gọi assertNewsletterReady với từng cặp (production, configured)
  // Kỳ vọng: không ném lỗi và cho phép tiếp tục quy trình gửi/lên lịch chiến dịch
  it.each([
    [true, true],
    [false, false],
    [false, true],
  ])('allows production=%s configured=%s', (production, configured) => {
    expect(() => assertNewsletterReady(production, configured)).not.toThrow();
  });
});

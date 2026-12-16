// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 1/7] Xem: docs/REBUILD_INDEX.md
// Các hằng số cấu hình cho tính năng đăng ký nhận tin (newsletter) và gửi chiến dịch email (ADR-025).

// Nội dung xác nhận đồng ý nhận email (spec 2026-11-07), được lưu kèm mỗi bản ghi đăng ký.
// Phải khớp với câu hiển thị ở footer (frontend-petshop/lib/newsletter.ts); nếu đổi cần sửa cả hai
// và chỉ áp dụng cho lượt đăng ký mới (bản ghi cũ giữ nguyên nội dung khách đã đồng ý).
export const NEWSLETTER_CONSENT_TEXT =
  'Bằng việc đăng ký, bạn đồng ý nhận email mẹo chăm sóc và ưu đãi từ Woofle & Meowcaron. Huỷ bất cứ lúc nào.';

// Trả về chung một thông báo cho mọi email để tránh bị lợi dụng dò xem ai đã đăng ký.
export const SUBSCRIBE_MESSAGE = 'Kiểm tra hộp thư để xác nhận đăng ký.';

export const CONFIRM_LINK_VALID_HOURS = 48;
export const RESEND_AFTER_MINUTES = 10; // Đăng ký lại trong khoảng thời gian này sẽ không gửi thêm mail
export const PENDING_KEPT_DAYS = 7; // Email chưa xác nhận sẽ bị xoá sau số ngày này

export const ADMIN_PAGE_SIZE = 20;
export const ADMIN_MAX_PAGE_SIZE = 100;

// Giới hạn độ dài nội dung và số sản phẩm nổi bật của chiến dịch email (spec 2026-11-10, ADR-025).
export const CAMPAIGN_LIMITS = {
  subject: 150,
  preheader: 150,
  content: 20_000,
  featured: 6,
} as const;

export const CAMPAIGN_PAGE_SIZE = 20;
export const CAMPAIGN_MAX_PAGE_SIZE = 50;
export const SCHEDULE_MAX_DAYS = 90; // Chặn đặt lịch quá xa (thường do nhập nhầm ngày)
export const DELIVERY_MAX_ATTEMPTS = 3; // Số lần thử lại tối đa khi gặp lỗi SMTP tạm thời
export const DELIVERY_STUCK_MINUTES = 10; // Giải phóng bản ghi kẹt ở trạng thái SENDING (do crash giữa chừng)
export const DELIVERY_KEPT_DAYS = 90; // Dọn danh sách người nhận của chiến dịch đã kết thúc sau số ngày này
export const SEND_TICK_SECONDS = 60;

// Tiền tố tiêu đề email quảng cáo theo Nghị định 91/2020/NĐ-CP và tiền tố gửi thử.
export const ADVERTISING_PREFIX = '[QC] ';
export const TEST_SEND_PREFIX = '[Thử] ';

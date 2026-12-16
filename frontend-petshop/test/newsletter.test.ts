// [Giai đoạn 11 — Frontend Test: Blog, Báo giá, Liên hệ & Bản tin] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho tính năng đăng ký nhận bản tin (newsletter, theo đặc tả 2026-11-07).
 *
 * Phạm vi kiểm tra:
 * 1. `validateNewsletter`: kiểm tra hợp lệ dữ liệu email từ form đăng ký ở footer.
 * 2. `subscribeBody` & `tokenBody`: lọc chặt payload mà tầng BFF (Next.js route handler) chuyển tiếp
 *    xuống backend để ngăn client gửi kèm trường thừa/trái phép.
 * 3. `parseNewsletterQuery`, `newsletterHref`, `newsletterApiPath`: đọc, chuẩn hóa và đồng bộ trạng
 *    thái bộ lọc (tab, từ khóa tìm kiếm, số trang) trên URL của trang quản trị `/admin/dang-ky-nhan-tin`.
 */
import { describe, expect, it } from 'vitest';
import {
  newsletterApiPath,
  newsletterHref,
  parseNewsletterQuery,
  subscribeBody,
  tokenBody,
  validateNewsletter,
} from '../lib/newsletter';

// Nhóm kiểm thử kiểm tra hợp lệ email ở form đăng ký nhận bản tin dưới chân trang.
describe('validateNewsletter', () => {
  // Đầu vào: lần lượt là email rỗng, email thiếu tên miền (`an@`), và email hợp lệ có khoảng trắng hai đầu.
  // Hành động: gọi `validateNewsletter`.
  // Kết quả mong đợi: báo đúng thông điệp lỗi tiếng Việt cho 2 ca lỗi và trả về object rỗng `{}` khi hợp lệ.
  it('needs a plausible email', () => {
    expect(validateNewsletter({ email: '' })).toEqual({ email: 'Nhập email' });
    expect(validateNewsletter({ email: 'an@' })).toEqual({
      email: 'Email không hợp lệ',
    });
    expect(validateNewsletter({ email: ' an@example.com ' })).toEqual({});
  });
});

// Nhóm kiểm thử chuẩn hóa request body tại tầng BFF trước khi gửi sang API backend.
describe('BFF bodies', () => {
  // Đầu vào: payload từ client có kèm trường lạ `role: 'admin'` cùng với `email`.
  // Hành động: gọi `subscribeBody`.
  // Kết quả mong đợi: loại bỏ trường lạ `role`, chỉ giữ lại `email` và luôn đính kèm `consent: true`
  // (do form giao diện đã hiển thị sẵn câu xác nhận đồng ý nhận tin).
  it('relays only the email and always sends consent: the form shows the sentence', () => {
    expect(subscribeBody({ email: 'an@example.com', role: 'admin' })).toEqual({
      email: 'an@example.com',
      consent: true,
    });
  });

  // Đầu vào: payload xác nhận/hủy đăng ký có chứa `token` kèm thêm trường thừa `email`.
  // Hành động: gọi `tokenBody`.
  // Kết quả mong đợi: chỉ chuyển tiếp duy nhất `{ token: 'abc' }`.
  it('relays only the token', () => {
    expect(tokenBody({ token: 'abc', email: 'x' })).toEqual({ token: 'abc' });
  });
});

// Nhóm kiểm thử quản lý trạng thái URL (query string) và sinh đường dẫn API cho trang quản trị newsletter.
describe('admin URL state', () => {
  // Đầu vào: `URLSearchParams` rỗng (người dùng mở trang quản trị lần đầu không kèm tham số).
  // Hành động: phân tích bằng `parseNewsletterQuery` và tạo lại URL bằng `newsletterHref`.
  // Kết quả mong đợi: mặc định về tab `confirmed`, không có từ khóa, trang 1; và URL gọn không kèm query thừa.
  it('defaults to confirmed, page 1, no search', () => {
    expect(parseNewsletterQuery(new URLSearchParams())).toEqual({
      tab: 'confirmed',
      q: '',
      page: 1,
    });
    expect(newsletterHref({ tab: 'confirmed', page: 1 })).toBe(
      '/admin/dang-ky-nhan-tin',
    );
  });

  // Đầu vào: chuỗi query đầy đủ `tab=pending&q=gmail&page=3`.
  // Hành động: gọi `parseNewsletterQuery`, rồi dựng lại link trang admin (`newsletterHref`) và path gọi API (`newsletterApiPath`).
  // Kết quả mong đợi: giữ nguyên đầy đủ tab, từ khóa và trang ở cả URL giao diện lẫn endpoint backend (`status=PENDING`).
  it('round-trips tab, search and page', () => {
    const q = parseNewsletterQuery(new URLSearchParams('tab=pending&q=gmail&page=3'));

    expect(q).toEqual({ tab: 'pending', q: 'gmail', page: 3 });
    expect(newsletterHref(q)).toBe(
      '/admin/dang-ky-nhan-tin?tab=pending&q=gmail&page=3',
    );
    expect(newsletterApiPath(q)).toBe(
      '/newsletter/subscribers?page=3&pageSize=20&status=PENDING&q=gmail',
    );
  });

  // Đầu vào: tab không hợp lệ (`tab=x`) kèm từ khóa tìm kiếm chỉ có 1 ký tự (`q=a`), và trường hợp `tab: 'all'`.
  // Hành động: phân tích query và gọi `newsletterApiPath`.
  // Kết quả mong đợi: tab lạ rơi về `CONFIRMED`, từ khóa ngắn dưới 2 ký tự bị bỏ qua (backend yêu cầu từ 2+ ký tự),
  // còn khi chọn `tab: 'all'` thì không truyền tham số `status` lên backend.
  it('drops a one-letter search (the backend wants 2+) and unknown tabs', () => {
    const q = parseNewsletterQuery(new URLSearchParams('tab=x&q=a'));

    expect(newsletterApiPath(q)).toBe(
      '/newsletter/subscribers?page=1&pageSize=20&status=CONFIRMED',
    );
    expect(newsletterApiPath({ tab: 'all', q: '', page: 1 })).toBe(
      '/newsletter/subscribers?page=1&pageSize=20',
    );
  });
});

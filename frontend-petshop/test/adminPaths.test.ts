// [Giai đoạn 8 — Frontend Test: BFF, Cookie httpOnly, Refresh & Revalidate] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra bộ lọc đường dẫn (allowlist) của BFF proxy dành cho trang quản trị (`adminBackendPath`).
 *
 * Mục đích bảo mật:
 * - Proxy quản trị chỉ được phép chuyển tiếp các nhánh API mà màn hình admin thực sự cần dùng.
 * - Ngăn chặn lỗ hổng truy cập nhầm endpoint nhạy cảm (như auth/refresh, auth/login)
 *   và chống tấn công path traversal hoặc chèn ký tự phân tách đường dẫn (`..`, `%2F`, khoảng trắng...).
 */

import { describe, expect, it } from 'vitest';
import { adminBackendPath } from '../lib/bff/adminPaths';

// Nhóm test kiểm tra toàn bộ quy tắc cho phép và từ chối đường dẫn của hàm adminBackendPath.
describe('adminBackendPath', () => {
  // Bối cảnh: các mảng segment thuộc những nhóm API quản trị hợp lệ (sản phẩm, đơn hàng, upload, bản tin, báo giá)
  // → gọi adminBackendPath() →
  // Mong đợi: ghép thành đường dẫn backend bắt đầu bằng '/' để chuyển tiếp request.
  it('forwards the admin areas the pages use', () => {
    expect(adminBackendPath(['products', 'admin'])).toBe('/products/admin');
    expect(adminBackendPath(['orders', 'NP-261022-29KVSW', 'confirm-payment'])).toBe(
      '/orders/NP-261022-29KVSW/confirm-payment',
    );
    expect(adminBackendPath(['uploads', 'image'])).toBe('/uploads/image');
    expect(adminBackendPath(['newsletter', 'subscribers', 'export'])).toBe(
      '/newsletter/subscribers/export',
    );
    expect(adminBackendPath(['quote-requests', 'admin'])).toBe('/quote-requests/admin');
  });

  // Bối cảnh: các đường dẫn thuộc nhóm auth (me, refresh, login, logout, hoặc thêm segment phụ sau me)
  // → gọi adminBackendPath() →
  // Mong đợi: chỉ cho phép đúng '/auth/me' để kiểm tra phiên hiện tại; mọi nhánh auth khác đều trả về null (bị chặn).
  it('allows only "who am I" from the auth area', () => {
    expect(adminBackendPath(['auth', 'me'])).toBe('/auth/me');
    expect(adminBackendPath(['auth', 'refresh'])).toBeNull();
    expect(adminBackendPath(['auth', 'login'])).toBeNull();
    expect(adminBackendPath(['auth', 'logout'])).toBeNull();
    expect(adminBackendPath(['auth', 'me', 'x'])).toBeNull();
  });

  // Bối cảnh: các khu vực API không thuộc trang quản trị (giỏ hàng, health check) hoặc mảng rỗng
  // → gọi adminBackendPath() →
  // Mong đợi: từ chối toàn bộ bằng cách trả về null.
  it('refuses areas the admin pages never call', () => {
    expect(adminBackendPath(['cart'])).toBeNull();
    expect(adminBackendPath(['health'])).toBeNull();
    expect(adminBackendPath([])).toBeNull();
  });

  // Bối cảnh: đường dẫn chứa ký tự leo thang thư mục ('..', '.'), dấu gạch chéo trần/mã hoá ('/', '%2F'),
  // segment rỗng hoặc chứa khoảng trắng → gọi adminBackendPath() →
  // Mong đợi: chặn hết (trả về null) để không thể thoát khỏi phạm vi API được phép.
  it('refuses paths that try to leave the API or smuggle separators', () => {
    expect(adminBackendPath(['products', '..', 'auth', 'refresh'])).toBeNull();
    expect(adminBackendPath(['products', '.'])).toBeNull();
    expect(adminBackendPath(['products', 'a/b'])).toBeNull();
    expect(adminBackendPath(['products', 'a%2Fb'])).toBeNull();
    expect(adminBackendPath(['products', ''])).toBeNull();
    expect(adminBackendPath(['products', 'a b'])).toBeNull();
  });
});

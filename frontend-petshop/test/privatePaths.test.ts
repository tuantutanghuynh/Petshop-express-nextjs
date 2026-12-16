// [Giai đoạn 8 — Frontend Test: BFF, Cookie httpOnly, Refresh & Revalidate] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho các hàm kiểm soát đường dẫn yêu cầu đăng nhập ở tầng BFF/Proxy (`lib/bff/privatePaths.ts`).
 *
 * Mục đích:
 * - Khách chưa đăng nhập truy cập trang riêng tư sẽ được proxy chuyển hướng thẳng sang trang đăng nhập.
 * - Kiểm tra việc phân loại đường dẫn nào là riêng tư (tài khoản, đặt hàng, khu vực admin) và đường dẫn nào công khai.
 * - Kiểm tra cách tạo URL chuyển hướng đăng nhập có giữ lại đường dẫn + query gốc (`?next=...`).
 * - Kiểm tra logic nhận diện sự hiện diện của cookie phiên đăng nhập theo từng môi trường (dev/production).
 *   Lưu ý: proxy chỉ kiểm tra có cookie hay không, còn quyền truy cập thực tế vẫn do backend quyết định.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasSessionCookie,
  loginRedirectPath,
  needsSignIn,
} from '../lib/bff/privatePaths';

// Khôi phục lại toàn bộ biến môi trường giả lập sau mỗi test (nhất là `APP_ENV`)
afterEach(() => vi.unstubAllEnvs());

// Nhóm kiểm thử hàm xác định đường dẫn có bắt buộc đăng nhập hay không (`needsSignIn`)
describe('needsSignIn', () => {
  // Đầu vào: các đường dẫn thuộc khu vực tài khoản (`/tai-khoan/...`) và trang đặt hàng (`/dat-hang`)
  // Hành động: gọi `needsSignIn` cho từng đường dẫn
  // Kết quả mong đợi: tất cả đều trả về `true`
  it('covers the account area and checkout', () => {
    for (const p of ['/tai-khoan', '/tai-khoan/', '/tai-khoan/don-hang/NP-1', '/dat-hang'])
      expect(needsSignIn(p)).toBe(true);
  });

  // Đầu vào: trang chủ, giỏ hàng, trang đăng nhập và các đường dẫn có tiền tố gần giống trang riêng tư
  // Hành động: gọi `needsSignIn` cho từng đường dẫn
  // Kết quả mong đợi: tất cả đều trả về `false` (tránh khớp nhầm prefix kiểu `/tai-khoan-x` hay `/administrator`)
  it('leaves every other page public, including look-alike paths and the cart', () => {
    for (const p of [
      '/',
      '/gio-hang',
      '/tai-khoan-x',
      '/dat-hang-ngay',
      '/dang-nhap',
      '/administrator',
    ])
      expect(needsSignIn(p)).toBe(false);
  });

  // Đầu vào: các đường dẫn khu vực quản trị `/admin/...` và chính trang đăng nhập admin `/admin/login`
  // Hành động: gọi `needsSignIn`
  // Kết quả mong đợi: bảo vệ toàn bộ `/admin/...` (`true`), nhưng loại trừ `/admin/login` (`false`) để không lặp chuyển hướng
  it('covers the admin area but not its login page', () => {
    for (const p of ['/admin', '/admin/', '/admin/san-pham', '/admin/san-pham/abc'])
      expect(needsSignIn(p)).toBe(true);
    for (const p of ['/admin/login', '/admin/login/'])
      expect(needsSignIn(p)).toBe(false);
  });
});

// Nhóm kiểm thử hàm tạo URL trang đăng nhập để chuyển hướng khi chưa có phiên (`loginRedirectPath`)
describe('loginRedirectPath', () => {
  // Đầu vào: đường dẫn tài khoản khách hàng (không có và có kèm query string `?a=1`)
  // Hành động: gọi `loginRedirectPath`
  // Kết quả mong đợi: chuyển về `/dang-nhap` kèm tham số `next` đã mã hóa URL để sau khi đăng nhập quay lại đúng trang cũ
  it('sends the visitor back to the same page and query after signing in', () => {
    expect(loginRedirectPath('/tai-khoan')).toBe('/dang-nhap?next=%2Ftai-khoan');
    expect(loginRedirectPath('/tai-khoan/don-hang/NP-1', '?a=1')).toBe(
      '/dang-nhap?next=%2Ftai-khoan%2Fdon-hang%2FNP-1%3Fa%3D1',
    );
  });

  // Đầu vào: đường dẫn thuộc khu vực quản trị `/admin/san-pham` kèm query `?page=2`
  // Hành động: gọi `loginRedirectPath`
  // Kết quả mong đợi: chuyển thẳng tới `/admin/login` (trang đăng nhập riêng cho quản trị viên)
  it('sends the admin area to the admin login page', () => {
    expect(loginRedirectPath('/admin/san-pham', '?page=2')).toBe('/admin/login');
  });
});

// Nhóm kiểm thử hàm kiểm tra trình duyệt có gửi kèm cookie phiên đăng nhập hay không (`hasSessionCookie`)
describe('hasSessionCookie', () => {
  // Hàm trợ giúp giả lập hàm đọc cookie (giống `cookies.get(name)` của Next.js) từ danh sách tên cookie đang có
  const jar = (names: string[]) => (name: string) =>
    (names.includes(name) ? { value: 'x' } : undefined);

  // Đầu vào: cookie chỉ có access token (`sc_at`) hoặc chỉ có refresh token (`sc_rt`)
  // Hành động: gọi `hasSessionCookie`
  // Kết quả mong đợi: trả về `true` cho cả hai trường hợp (vì có refresh token thì BFF vẫn có thể làm mới phiên)
  it('is true with either the access or the refresh cookie', () => {
    expect(hasSessionCookie(jar(['sc_at']))).toBe(true);
    expect(hasSessionCookie(jar(['sc_rt']))).toBe(true);
  });

  // Đầu vào: chỉ có cookie lạ không liên quan đến phiên đăng nhập
  // Hành động: gọi `hasSessionCookie`
  // Kết quả mong đợi: trả về `false`
  it('is false with no session cookie', () => {
    expect(hasSessionCookie(jar(['other']))).toBe(false);
  });

  // Đầu vào: môi trường `APP_ENV=production`, nơi cookie bắt buộc dùng tiền tố bảo mật `__Host-`
  // Hành động: giả lập biến môi trường production rồi kiểm tra tên cookie thường và tên có tiền tố `__Host-`
  // Kết quả mong đợi: từ chối `sc_rt` (`false`) và chỉ chấp nhận `__Host-sc_rt` (`true`)
  it('uses the __Host- names in production', () => {
    vi.stubEnv('APP_ENV', 'production');
    expect(hasSessionCookie(jar(['sc_rt']))).toBe(false);
    expect(hasSessionCookie(jar(['__Host-sc_rt']))).toBe(true);
  });
});

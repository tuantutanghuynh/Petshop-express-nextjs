// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 4/11] Xem: docs/REBUILD_INDEX.md
// Xác định các tuyến đường yêu cầu đăng nhập, đích chuyển hướng login và kiểm tra nhanh cookie phiên.

import { cookieNames } from './cookies';

// [Giai đoạn 8 / 10 — Khu vực khách hàng] Các trang chỉ có ý nghĩa khi khách đã đăng nhập. Vì đây là shell tĩnh tải dữ liệu trên trình duyệt,
// nếu không chặn sớm người dùng sẽ thấy khung skeleton rồi mới hiện nút "Đăng nhập".
// So khớp theo trọn vẹn segment nên "/tai-khoan-x" sẽ không bị nhầm là khu vực tài khoản.
const PRIVATE_PREFIXES = ['/tai-khoan', '/dat-hang'];

// [Giai đoạn 12A — Khu vực quản trị] Dùng chung cookie phiên (ADR-029) nhưng có trang đăng nhập riêng,
// bản thân trang /admin/login phải luôn truy cập được khi chưa có phiên.
const ADMIN_PREFIX = '/admin';
const ADMIN_LOGIN = '/admin/login';

const underPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

// Kiểm tra đường dẫn có thuộc khu vực admin cần đăng nhập hay không (loại trừ /admin/login)
function isAdminArea(pathname: string): boolean {
  return underPrefix(pathname, ADMIN_PREFIX) && !underPrefix(pathname, ADMIN_LOGIN);
}

// Trả về true nếu đường dẫn bắt buộc người dùng phải có phiên đăng nhập
export function needsSignIn(pathname: string): boolean {
  return isAdminArea(pathname) || PRIVATE_PREFIXES.some((p) => underPrefix(pathname, p));
}

// Tạo đường dẫn chuyển hướng về trang đăng nhập phù hợp (admin hoặc khách kèm query `next`)
export function loginRedirectPath(pathname: string, search = ''): string {
  if (isAdminArea(pathname)) {
    return ADMIN_LOGIN;
  }

  return `/dang-nhap?next=${encodeURIComponent(pathname + search)}`;
}

// Kiểm tra lạc quan sự tồn tại của cookie phiên: cookie vẫn có thể còn sau khi phiên đã bị thu hồi.
// Quyền truy cập thực sự vẫn do backend quyết định; nếu hết hạn, trang sẽ fallback về SignInRedirect
// (hoặc AdminShell ở khu vực quản trị).
export function hasSessionCookie(get: (name: string) => unknown): boolean {
  const { access, refresh } = cookieNames();
  return Boolean(get(access) || get(refresh));
}

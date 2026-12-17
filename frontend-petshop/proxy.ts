// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Middleware/proxy chặn sớm các route yêu cầu đăng nhập (/tai-khoan, /dat-hang, /admin)
// để chuyển hướng khách chưa có session cookie sang trang đăng nhập trước khi tải trang riêng tư.

import { NextResponse, type NextRequest } from 'next/server';
import {
  hasSessionCookie,
  loginRedirectPath,
  needsSignIn,
} from './lib/bff/privatePaths';

// Chuyển hướng người dùng chưa đăng nhập thẳng tới trang đăng nhập thay vì tải trang riêng tư trước.
// Chỉ kiểm tra sự tồn tại của cookie (không gọi backend, không giải mã token); vẫn kiểm tra lại
// needsSignIn để hành vi luôn đúng kể cả khi matcher được mở rộng về sau.
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    !needsSignIn(pathname) ||
    hasSessionCookie((name) => request.cookies.get(name))
  ) {
    return NextResponse.next();
  }

  return NextResponse.redirect(
    new URL(loginRedirectPath(pathname, search), request.url),
  );
}

// Bỏ qua proxy đối với request prefetch vì router phía client có thể cache redirect:
// nếu cache lại, sau khi đăng nhập xong router.replace('/tai-khoan') sẽ phát lại redirect cũ về /dang-nhap.
// Khi đó prefetch chỉ nhận static shell, còn điều hướng client lúc chưa đăng nhập sẽ đi qua SignInRedirect.
// Lưu ý: chỉ dùng giá trị literal vì Next.js đọc matcher tại thời điểm build và bỏ qua biến.
export const config = {
  matcher: [
    // [Giai đoạn 8 / 10] Các trang riêng tư của khách hàng
    {
      source: '/tai-khoan/:path*',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
    {
      source: '/dat-hang',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
    // [Giai đoạn 12A] Khu vực quản trị (ADR-029). /admin/login cũng khớp matcher nhưng needsSignIn sẽ cho đi qua.
    {
      source: '/admin/:path*',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};

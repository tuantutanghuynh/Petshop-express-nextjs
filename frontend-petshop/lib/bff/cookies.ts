// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 1/11] Xem: docs/REBUILD_INDEX.md
// Cấu hình và hàm tiện ích cho cookie phiên đăng nhập của tầng Next.js BFF.
// httpOnly: ngăn script trên trang (kể cả mã tiêm XSS) đọc token.
// SameSite=Lax: chặn website khác lợi dụng trình duyệt gửi cookie theo cross-site POST.
// Ở production, tiền tố __Host- khoá chặt cookie vào đúng host hiện tại, bắt buộc HTTPS và path "/".
// Môi trường local http://localhost không hỗ trợ tiền tố này (vì yêu cầu cờ Secure) nên dùng tên thường.

// Ngắn hơn JWT 15 phút đúng 1 phút: hễ cookie còn tồn tại thì token vẫn còn hạn,
// nhờ đó hết phiên được phát hiện qua việc mất cookie thay vì phải chờ một request lỗi từ backend.
export const ACCESS_MAX_AGE = 14 * 60;

// Thời hạn của refresh token khớp với cấu hình phía backend (7 ngày)
export const REFRESH_MAX_AGE = 7 * 24 * 60 * 60;

export type CookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
};

// Kiểm tra ứng dụng đang chạy ở môi trường production hay không
export function isProduction(): boolean {
  return process.env.APP_ENV === 'production';
}

// Trả về tên cookie access/refresh (có gắn tiền tố __Host- ở production)
export function cookieNames(production = isProduction()): { access: string; refresh: string } {
  const prefix = production ? '__Host-' : '';
  return {
    access: `${prefix}sc_at`,
    refresh: `${prefix}sc_rt`,
  };
}

// Tạo tập tuỳ chọn cookie mặc định cho phiên đăng nhập
export function cookieOptions(production: boolean, maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/',
    maxAge,
  };
}

// Bật cờ Secure trên mọi địa chỉ HTTPS, không chỉ riêng production (ví dụ bản preview trên Vercel
// cũng chạy qua HTTPS dù dùng tên cookie không có tiền tố). `proto` là header X-Forwarded-Proto.
export function securedCookieOptions(
  options: CookieOptions,
  proto: string | null,
): CookieOptions {
  return {
    ...options,
    secure: options.secure || proto?.split(',')[0].trim() === 'https',
  };
}

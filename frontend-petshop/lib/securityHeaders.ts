// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 2/11] Xem: docs/REBUILD_INDEX.md
// Khai báo các HTTP security header cho mọi trang (được gắn trong next.config.ts).
// Không cấu hình HSTS tại đây vì Vercel đã tự động gửi header này.

// Xây dựng chính sách Content-Security-Policy cho các nguồn tài nguyên mà trang được phép tải.
// Đang chạy ở chế độ Report-Only (trình duyệt chỉ báo vi phạm ở console, chưa chặn tài nguyên);
// sẽ chuyển sang thực thi (bỏ "-Report-Only") sau khi bản live chạy ổn định không còn cảnh báo.
// Cần 'unsafe-inline' cho inline script mà Next.js chèn vào trang prerender (không có nonce theo request),
// và thêm 'unsafe-eval' khi chạy next dev.
function contentPolicy(dev: boolean): string {
  // Một số màn hình admin gọi trực tiếp danh sách công khai (danh mục, cài đặt) từ API không qua BFF relay.
  const api = URL.canParse(process.env.NEXT_PUBLIC_API_URL ?? '')
    ? ` ${new URL(process.env.NEXT_PUBLIC_API_URL!).origin}`
    : '';

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // Cho phép data: và blob: để xem trước ảnh người dùng vừa chọn trước khi tải lên server.
    `img-src 'self' data: blob: https://res.cloudinary.com${dev ? ' http://localhost:4000' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${api}${dev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Tương đương X-Frame-Options bên dưới, dành cho trình duyệt chỉ đọc chỉ thị CSP này.
    "frame-ancestors 'none'",
  ].join('; ');
}

// Trả về danh sách header bảo mật dùng cho cấu hình headers() của Next.js.
export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    // Cấm mọi trang web khác nhúng website vào iframe (chống clickjacking).
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // Tránh rò rỉ token đặt lại mật khẩu qua header Referer khi điều hướng ra ngoài.
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Content-Security-Policy-Report-Only', value: contentPolicy(dev) },
  ];
}

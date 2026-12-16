// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 3/11] Xem: docs/REBUILD_INDEX.md
// Trích xuất địa chỉ IP thật của người dùng từ header proxy để chuyển tiếp sang backend.

import { isIP } from 'node:net';

// Lấy IP người truy cập do nền tảng đứng trước Next.js gắn vào (Vercel đặt IP khách đầu tiên
// trong X-Forwarded-For, dự phòng bằng X-Real-IP). BFF gửi giá trị này qua X-Client-IP để
// Express áp dụng rate limit đăng nhập theo từng khách thay vì theo IP máy chủ Next.js.
// Chuỗi không đúng định dạng IP sẽ bị bỏ qua để Express tự fallback về địa chỉ kết nối.
export function clientIpFrom(headers: Headers): string | undefined {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded && isIP(forwarded)) {
    return forwarded;
  }

  const real = headers.get('x-real-ip')?.trim();
  if (real && isIP(real)) {
    return real;
  }

  return undefined;
}

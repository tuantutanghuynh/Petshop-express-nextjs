// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 2/11] Xem: docs/REBUILD_INDEX.md
// Kiểm tra nguồn gốc (Origin) nhằm chống tấn công CSRF cho các request ghi dữ liệu tại tầng BFF.

// Yêu cầu Origin header của request phải trùng khớp chính xác với origin của trang web.
// Cookie SameSite=Lax đã chặn phần lớn cross-site POST; đây là lớp bảo vệ thứ hai.
// Request thiếu Origin sẽ bị từ chối vì trình duyệt luôn gửi Origin với các lệnh fetch
// cross-origin cũng như POST/PATCH/DELETE cùng nguồn.
export function isSameOrigin(origin: string | null, siteUrl: string): boolean {
  if (!origin) {
    return false;
  }

  try {
    return new URL(origin).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}

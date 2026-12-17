// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Quy định whitelist các đường dẫn backend mà admin relay (app/api/admin/[...path]/route.ts)
// được phép chuyển tiếp. Trước đây trang admin gọi thẳng Express bằng bearer token lưu ở localStorage;
// nay mọi request đi qua Next.js để giữ token an toàn trong httpOnly session cookie (ADR-029).
//
// Lưu ý bảo mật: relay chỉ đính kèm access token của chính người gọi nên không thể tự nâng quyền
// (backend vẫn kiểm tra role trên từng route admin). Whitelist ngăn relay biến thành proxy mở:
// các endpoint auth chạm tới refresh token (login, refresh, logout) có BFF route riêng và tuyệt đối
// không được gọi qua đây; mọi path chứa ".." nhằm thoát khỏi /api/v1 đều bị chặn trước khi gửi.

// Mở rộng dần các prefix theo từng nhóm màn hình quản trị trong Giai đoạn 12:
const ADMIN_PREFIXES = [
  'products', // Giai đoạn 12C: Sản phẩm & tồn kho
  'orders', // Giai đoạn 12B: Đơn hàng
  'categories', // Giai đoạn 12C: Cây danh mục
  'blog', // Giai đoạn 12D: Bài viết
  'gallery', // Giai đoạn 12D: Thư viện ảnh
  'uploads', // Giai đoạn 12A: Upload ảnh qua relay
  'settings', // Giai đoạn 12D: Cấu hình shop
  'quote-requests', // Giai đoạn 12B: Yêu cầu báo giá
  'contact', // Giai đoạn 12B: Tin nhắn liên hệ
  'newsletter', // Giai đoạn 12D: Bản tin & người đăng ký
  'reviews', // Giai đoạn 12B: Kiểm duyệt đánh giá
] as const;

// Endpoint auth duy nhất được cho phép qua relay để layout admin đọc email và role hiện tại
const ADMIN_EXACT = ['auth/me'] as const;

// Mỗi segment là một đoạn URL giữa các dấu "/": chỉ chấp nhận chữ, số và ký tự URL an toàn,
// chặn lén chèn "%2F" hoặc đoạn rỗng từ "//"; các đoạn "." và ".." bị chặn riêng bên dưới.
const SEGMENT = /^[A-Za-z0-9_.~-]+$/;

// Giới hạn dung lượng một file upload qua relay. Vercel Function từ chối body lớn hơn khoảng 4.5MB;
// trình duyệt nén ảnh trước (lib/imageShrink.ts) và hằng số này là chốt chặn cuối nếu file vẫn quá lớn.
export const ADMIN_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

// Ghép các segment từ catch-all route thành path backend (ví dụ "/products/admin"),
// trả về null nếu đường dẫn không hợp lệ hoặc không nằm trong whitelist của relay.
export function adminBackendPath(segments: readonly string[]): string | null {
  if (segments.length === 0) {
    return null;
  }

  // Từ chối mọi segment chứa ký tự lạ hoặc nỗ lực leo thư mục ("." / "..")
  if (!segments.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) {
    return null;
  }

  const joined = segments.join('/');
  const allowed =
    (ADMIN_EXACT as readonly string[]).includes(joined) ||
    (ADMIN_PREFIXES as readonly string[]).includes(segments[0]);

  return allowed ? `/${joined}` : null;
}

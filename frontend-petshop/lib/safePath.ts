// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Kiểm tra đường dẫn nội bộ an toàn để chống lỗi chuyển hướng mở (open redirect).
// Chỉ kiểm tra ký tự đầu là chưa đủ vì trình duyệt tự bỏ ký tự tab/xuống dòng trong URL,
// hiểu "\" như "/" và chuẩn hóa "/./", nên "/<tab>/example.com" hay "/\example.com" đều
// có thể điều hướng sang tên miền ngoài. Dùng cho tham số ?next= sau đăng nhập và mọi link admin nhập.

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const BASE = 'http://this-site.invalid';

// Trả về true nếu đường dẫn chắc chắn nằm trong cùng trang web (ví dụ "/blog?page=2").
export function isSameSitePath(href: string): boolean {
  if (!href.startsWith('/') || CONTROL_OR_BACKSLASH.test(href)) {
    return false;
  }

  try {
    // Parse với origin giả để xác nhận URL sau khi trình duyệt chuẩn hóa vẫn cùng origin và không phải protocol-relative.
    const url = new URL(href, BASE);
    return url.origin === BASE && !url.pathname.startsWith('//');
  } catch {
    return false;
  }
}

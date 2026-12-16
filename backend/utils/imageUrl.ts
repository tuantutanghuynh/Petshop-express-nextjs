// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Kiểm tra tính hợp lệ và an toàn của đường dẫn ảnh được chọn từ trang quản trị.
// Chỉ chấp nhận URL https (như Cloudinary) hoặc đường dẫn /uploads/ cũ trên server; từ chối javascript:, data:, http: và //host.

// Xác thực một giá trị có phải URL ảnh hợp lệ hay không.
export function isImageUrl(value: unknown): boolean {
  // Từ chối giá trị không phải chuỗi hoặc chứa khoảng trắng, dấu gạch chéo ngược.
  if (typeof value !== 'string' || /[\s\\]/.test(value.trim())) {
    return false;
  }

  const url = value.trim();

  // Cho phép ảnh local cũ trong /uploads/ (chặn path traversal ".." và protocol-relative "//").
  if (/^\/uploads\/[^/]/.test(url)) {
    return !url.includes('..');
  }

  // Các URL bên ngoài bắt buộc phải dùng giao thức https để tránh mixed-content và XSS.
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export default isImageUrl;

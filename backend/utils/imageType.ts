// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Kiểm tra định dạng thật của ảnh tải lên thông qua các byte đầu tiên ("magic numbers").
// Không tin Content-Type do trình duyệt gửi lên; chỉ chấp nhận 3 định dạng hợp lệ (loại GIF và SVG vì SVG có thể chứa script).

// Các định dạng ảnh được hệ thống cho phép hiển thị.
export type ImageType = 'jpeg' | 'png' | 'webp';

// So sánh chuỗi byte chữ ký (signature) tại vị trí `at` trong buffer.
const startsWith = (buf: Buffer, sig: number[], at = 0) =>
  sig.every((b, i) => buf[at + i] === b);

// Nhận diện loại ảnh thật từ buffer; trả về null nếu không phải JPEG, PNG hoặc WebP.
export function detectImageType(buf: Buffer): ImageType | null {
  // Ảnh hợp lệ tối thiểu phải đủ 12 byte đầu để kiểm tra chữ ký (bao gồm header WebP).
  if (buf.length < 12) {
    return null;
  }

  if (startsWith(buf, [0xff, 0xd8, 0xff])) {
    return 'jpeg';
  }

  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }

  // Định dạng WebP có cấu trúc header: RIFF <kích thước 4 byte> WEBP.
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }

  return null;
}

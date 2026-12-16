// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử tiện ích nhận diện định dạng ảnh dựa trên magic bytes (`detectImageType`).
 * Mục tiêu: đảm bảo ảnh người dùng tải lên được kiểm tra bằng chính các byte đầu tiên của file,
 * thay vì tin vào MIME type hoặc đuôi file do trình duyệt gửi lên (tránh file text/HTML/SVG giả mạo ảnh).
 */
import { describe, expect, it } from 'vitest';
import { detectImageType } from '../utils/imageType';

// Helper tạo nhanh một Buffer bắt đầu bằng các magic bytes truyền vào và đệm thêm 8 byte 0 ở cuối
// để đảm bảo Buffer đủ độ dài tối thiểu khi kiểm tra chữ ký định dạng file.
const bytes = (...b: number[]) => Buffer.from([...b, 0, 0, 0, 0, 0, 0, 0, 0]);

// Nhóm kiểm thử hàm detectImageType với cả định dạng ảnh hợp lệ lẫn các nội dung không hợp lệ/giả mạo.
describe('detectImageType', () => {
  // Bối cảnh: truyền lần lượt các Buffer có magic bytes chuẩn của JPEG (FF D8 FF E0),
  // PNG (89 50 4E 47 0D 0A 1A 0A) và WebP (RIFF + 4 byte kích thước + WEBPVP8).
  // Kỳ vọng: trả về đúng chuỗi định dạng tương ứng là 'jpeg', 'png' và 'webp'.
  it('recognises JPEG, PNG and WebP', () => {
    expect(detectImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(detectImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png');
    expect(
      detectImageType(
        Buffer.concat([
          Buffer.from('RIFF'),
          Buffer.from([1, 2, 3, 4]),
          Buffer.from('WEBPVP8 '),
        ]),
      ),
    ).toBe('webp');
  });

  // Bối cảnh: truyền các Buffer chứa văn bản thuần, HTML chứa script, SVG, GIF,
  // file RIFF nhưng là âm thanh WAV (không phải WebP), hoặc Buffer quá ngắn không đủ magic bytes.
  // Kỳ vọng: tất cả đều bị từ chối (trả về null) để không cho phép tải lên Cloudinary.
  it.each([
    ['text', Buffer.from('hello world, not an image')],
    ['HTML', Buffer.from('<html><script>alert(1)</script></html>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['GIF', Buffer.from('GIF89a........')],
    [
      'a RIFF that is not WebP (WAV)',
      Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.from([1, 2, 3, 4]),
        Buffer.from('WAVEfmt '),
      ]),
    ],
    ['too short', Buffer.from([0xff, 0xd8])],
  ])('refuses %s', (_name, buf) => {
    expect(detectImageType(buf)).toBeNull();
  });
});

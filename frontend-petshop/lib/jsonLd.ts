// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Tuần tự hoá dữ liệu có cấu trúc (schema.org JSON-LD) để nhúng an toàn vào thẻ <script type="application/ld+json">.
// Cảnh báo bảo mật: không dùng JSON.stringify trực tiếp vì trình phân tích HTML sẽ đóng thẻ script ngay tại
// chuỗi "</script" đầu tiên bên trong JSON (gây XSS, ví dụ tiêu đề bài viết chứa "</script><script>alert(1)</script>").
// Escape các ký tự <, >, & cùng U+2028, U+2029 sang dạng \uXXXX hợp lệ để chặn đóng thẻ sớm và lỗi ngắt dòng,
// trong khi các công cụ tìm kiếm vẫn đọc được dữ liệu y nguyên.

const UNSAFE = /[<>&\u2028\u2029]/g;

// Chuyển dữ liệu sang chuỗi JSON đã escape các ký tự nguy hiểm khi đặt trong thẻ <script>.
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(
    UNSAFE,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

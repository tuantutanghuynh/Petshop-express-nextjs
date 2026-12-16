// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho hàm `serializeJsonLd` (chuyển dữ liệu cấu trúc sang chuỗi JSON-LD an toàn).
 *
 * Tại sao cần kiểm tra:
 * - JSON-LD được nhúng trực tiếp vào thẻ `<script type="application/ld+json">` bằng `dangerouslySetInnerHTML`.
 * - Trình phân tích HTML sẽ kết thúc thẻ `<script>` ngay khi thấy chuỗi `</script` đầu tiên (bất kể
 *   nó đang nằm trong chuỗi JSON), nên dữ liệu từ database (tiêu đề bài viết, tên sản phẩm...) có thể
 *   bị lợi dụng để đóng thẻ sớm và chèn mã độc (XSS).
 * - Các test này khóa chặt cơ chế escape ký tự đặc biệt mà vẫn giữ nguyên tính hợp lệ của JSON.
 */
import { describe, expect, it } from 'vitest';
import { serializeJsonLd } from '../lib/jsonLd';

// Nhóm kiểm thử cơ chế tuần tự hóa và escape ký tự nguy hiểm của `serializeJsonLd`.
describe('serializeJsonLd', () => {
  // Đầu vào: object chứa chuỗi tấn công đóng thẻ script (`</script><script>alert(1)</script>`).
  // Hành động: gọi `serializeJsonLd`.
  // Kết quả mong đợi: chuỗi đầu ra không chứa `</script` (không phân biệt hoa thường) và không còn ký tự `<`.
  it('cannot be broken out of by a closing script tag in a value', () => {
    const out = serializeJsonLd({
      headline: '</script><script>alert(1)</script>',
    });

    expect(out).not.toMatch(/<\/script/i);
    expect(out).not.toContain('<');
  });

  // Đầu vào: object chứa tất cả các ký tự đặc biệt bên trong thẻ script HTML (`<`, `>`, `&`, `\u2028`, `\u2029`).
  // Hành động: gọi `serializeJsonLd`.
  // Kết quả mong đợi: mọi ký tự nguy hiểm đều bị loại bỏ ở dạng nguyên bản và được mã hóa sang Unicode escape (`\u003c`, `\u0026`...).
  it('escapes every character that is special inside an HTML script element', () => {
    const out = serializeJsonLd({
      a: '<!-- x -->',
      b: 'Tom & Jerry',
      c: 'a > b',
      d: 'line\u2028sep\u2029end',
    });

    for (const ch of ['<', '>', '&', '\u2028', '\u2029'])
      expect(out).not.toContain(ch);

    expect(out).toContain('\\u003c');
    expect(out).toContain('\\u0026');
  });

  // Đầu vào: object JSON-LD hoàn chỉnh (BlogPosting) có tiếng Việt có dấu, thẻ HTML `<b>`, dấu `&` và emoji.
  // Hành động: tuần tự hóa bằng `serializeJsonLd` rồi phân tích ngược lại bằng `JSON.parse`.
  // Kết quả mong đợi: dữ liệu sau khi parse lại giống hệt 100% dữ liệu ban đầu.
  it('still produces valid JSON that parses back to the exact same data', () => {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Bao lâu tẩy giun cho mèo? <b>Lịch</b> & liều — 2026',
      author: { '@type': 'Person', name: 'Nguyễn Thị Ánh 🐶' },
    };

    expect(JSON.parse(serializeJsonLd(data))).toEqual(data);
  });

  // Kiểm thử hàng loạt nhiều chuỗi biên nguy hiểm/đặc biệt (thẻ đóng script, comment HTML, CDATA,
  // dấu nháy, dấu gạch chéo ngược, tiếng Việt, emoji, ký tự phân tách dòng Unicode, chuỗi SQL, chuỗi rỗng).
  // Hành động: tuần tự hóa bằng `serializeJsonLd` rồi parse lại bằng `JSON.parse`.
  // Kết quả mong đợi: giá trị phục hồi khớp tuyệt đối với đầu vào và chuỗi xuất ra không chứa ký tự gây thoát thẻ.
  it.each([
    '</script>',
    '</SCRIPT >',
    '<!--',
    ']]>',
    '"quoted" \\ backslash',
    'emoji 🐶🐱 and Vietnamese: Đặng Thị Ổn',
    '\u2028\u2029',
    "' OR 1=1 --",
    '',
  ])('round-trips %j unchanged and stays tag-safe', (value) => {
    const out = serializeJsonLd({ value });

    expect(JSON.parse(out).value).toBe(value);
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
  });
});

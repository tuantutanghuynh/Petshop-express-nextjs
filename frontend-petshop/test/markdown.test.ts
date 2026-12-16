// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các tiện ích xử lý Markdown trong `lib/markdown`:
 * - `renderMarkdown`: chuyển đổi Markdown sang HTML an toàn (chống tấn công XSS nhưng vẫn giữ
 *   nguyên định dạng soạn thảo hợp lệ cho mô tả sản phẩm và bài viết blog).
 * - `excerptFromContent`: rút gọn nội dung Markdown thành đoạn trích văn bản thuần (plain text)
 *   dùng cho thẻ mô tả SEO và danh sách bài viết.
 */
import { describe, expect, it } from 'vitest';
import { excerptFromContent, renderMarkdown } from '../lib/markdown';

// Nhóm kiểm thử chuyển đổi Markdown sang HTML và bộ lọc bảo mật chống XSS của `renderMarkdown`.
describe('renderMarkdown', () => {
  // Đầu vào: chuỗi Markdown cơ bản gồm tiêu đề cấp 1 và chữ in đậm.
  // Hành động: gọi `renderMarkdown`.
  // Kết quả mong đợi: sinh ra thẻ HTML tương ứng (`<h1>Xin chào</h1>`).
  it('renders basic markdown to HTML', () => {
    expect(renderMarkdown('# Xin chào\n\n**đậm**')).toContain('<h1>Xin chào</h1>');
  });

  // Đầu vào: các giá trị rỗng hoặc không tồn tại (`null`, `undefined`, chuỗi rỗng `''`).
  // Hành động: gọi `renderMarkdown`.
  // Kết quả mong đợi: trả về chuỗi rỗng `''` an toàn mà không ném lỗi.
  it.each([null, undefined, ''])('returns an empty string for %s', (input) => {
    expect(renderMarkdown(input)).toBe('');
  });

  // Kiểm thử bảo mật XSS: thử hàng loạt payload nguy hiểm (thẻ `<script>`, thuộc tính `onerror`,
  // liên kết `javascript:` kể cả viết hoa thường lẫn mã hóa HTML entity, `<iframe>`, `<svg onload>`,
  // `<object>`, `<form>`, `<style>`).
  // Hành động: chạy qua `renderMarkdown`.
  // Kết quả mong đợi: toàn bộ phần tử/thuộc tính độc hại đều bị bộ lọc (sanitizer) loại bỏ khỏi HTML đầu ra.
  it.each([
    ['script tag', '<script>alert(1)</script>hi', /<script/i],
    ['inline handler', '<img src=x onerror=alert(1)>', /onerror/i],
    ['javascript: link', '[x](javascript:alert(1))', /javascript:/i],
    ['iframe', '<iframe src="https://evil.example"></iframe>', /<iframe/i],
    ['svg onload', '<svg onload=alert(1)><circle/></svg>', /onload|<svg/i],
    ['mixed-case javascript: href', '<a href="JaVaScRiPt:alert(1)">x</a>', /javascript:/i],
    [
      'entity-encoded javascript: link',
      '[x](&#106;avascript:alert(1))',
      /javascript:|&#106;avascript/i,
    ],
    ['object tag', '<object data="https://evil.example/x.swf"></object>', /<object/i],
    [
      'form tag',
      '<form action="https://evil.example"><input name="p"></form>',
      /<form|<input/i,
    ],
    ['style tag', '<style>body{display:none}</style>hi', /<style/i],
  ])('strips %s from the output', (_name, input, forbidden) => {
    expect(renderMarkdown(input)).not.toMatch(forbidden);
  });

  // Kiểm thử các định dạng hợp lệ mà quản trị viên thường viết trong mô tả sản phẩm và bài blog
  // phải đi qua bộ lọc an toàn nguyên vẹn (liên kết, ảnh, danh sách, in đậm/nghiêng/gạch ngang,
  // trích dẫn, đường kẻ ngang, khối mã, bảng, tiêu đề).
  // Lưu ý: các thẻ rỗng (void element) được so khớp không cần dấu đóng vì `<hr>` và `<hr />` tương đương trong HTML.
  it.each([
    [
      'links',
      '[Pate](https://example.vn/pate) [nội bộ](/san-pham) [mail](mailto:a@b.vn)',
      [
        '<a href="https://example.vn/pate">Pate</a>',
        '<a href="/san-pham">nội bộ</a>',
        '<a href="mailto:a@b.vn">mail</a>',
      ],
    ],
    [
      'images',
      '![Mèo con](https://res.cloudinary.com/x/meo.jpg "Mèo")',
      ['<img src="https://res.cloudinary.com/x/meo.jpg" alt="Mèo con" title="Mèo"'],
    ],
    ['lists', '- một\n- hai\n\n1. ba', ['<ul>', '<li>một</li>', '<ol>']],
    [
      'emphasis',
      '**đậm** *nghiêng* ~~gạch~~',
      ['<strong>đậm</strong>', '<em>nghiêng</em>', '<del>gạch</del>'],
    ],
    ['quotes and rules', '> trích dẫn\n\n---', ['<blockquote>', '<hr']],
    ['code', '`a < b`\n\n```\nx = 1\n```', ['<code>a &lt; b</code>', '<pre><code>x = 1']],
    [
      'tables',
      '| Cỡ | Giá |\n|---|---|\n| 70g | 25.000 |',
      ['<table>', '<th>Cỡ</th>', '<td>25.000</td>'],
    ],
    ['headings', '## Hai\n\n### Ba', ['<h2>Hai</h2>', '<h3>Ba</h3>']],
  ])('keeps %s', (_name, input, expected) => {
    const html = renderMarkdown(input);
    for (const part of expected)
      expect(html).toContain(part);
  });
});

// Nhóm kiểm thử hàm tạo đoạn trích văn bản ngắn `excerptFromContent`.
describe('excerptFromContent', () => {
  // Đầu vào: chuỗi Markdown có ký hiệu `#`, `**`, `` ` `` và nhiều khoảng trắng/xuống dòng liên tiếp.
  // Hành động: gọi `excerptFromContent`.
  // Kết quả mong đợi: loại bỏ ký tự cú pháp Markdown và gom gọn các khoảng trắng thành một dấu cách đơn.
  it('removes markdown syntax characters and collapses whitespace', () => {
    expect(excerptFromContent('# Tiêu đề\n\n**đậm**   và `code`')).toBe(
      'Tiêu đề đậm và code',
    );
  });

  // Đầu vào: hai chuỗi ở ranh giới độ dài tối đa mặc định (155 ký tự và 156 ký tự).
  // Hành động: gọi `excerptFromContent`.
  // Kết quả mong đợi: chuỗi đúng 155 ký tự giữ nguyên không cắt; chuỗi 156 ký tự bị cắt về 155 ký tự kèm `...`.
  it('keeps text of exactly maxLength untouched and truncates at maxLength + 1', () => {
    expect(excerptFromContent('a'.repeat(155))).toHaveLength(155);
    expect(excerptFromContent('a'.repeat(156))).toBe(`${'a'.repeat(155)}...`);
  });

  // Đầu vào: các giá trị rỗng hoặc chỉ gồm khoảng trắng (`null`, `undefined`, `''`, `'   '`).
  // Hành động: gọi `excerptFromContent`.
  // Kết quả mong đợi: trả về chuỗi rỗng `''`.
  it.each([null, undefined, '', '   '])('returns an empty string for %j', (input) => {
    expect(excerptFromContent(input)).toBe('');
  });

  // Đầu vào: văn bản chứa dấu tiếng Việt đầy đủ và ký tự emoji.
  // Hành động: gọi `excerptFromContent`.
  // Kết quả mong đợi: giữ nguyên vẹn toàn bộ dấu tiếng Việt và emoji, không làm hỏng ký tự Unicode.
  it('keeps Vietnamese diacritics and emoji intact', () => {
    expect(excerptFromContent('Nguyễn Thị Ánh 🐶')).toBe('Nguyễn Thị Ánh 🐶');
  });
});

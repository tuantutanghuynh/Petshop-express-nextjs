// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra trình soạn thảo văn bản giàu định dạng (TipTap) và các hàm chuyển đổi Markdown.
 *
 * Mục tiêu kiểm thử:
 * - Đảm bảo nội dung nạp vào editor và xuất ngược ra Markdown không làm thay đổi HTML hiển thị.
 * - Xác nhận editor hỗ trợ đúng các loại node/mark (H2, H3, danh sách, trích dẫn, link, ảnh)
 *   và khoá những định dạng không phù hợp (H1, gạch chân underline).
 * - Phát hiện chính xác nội dung có cú pháp không tương thích (như bảng Markdown) qua `keepsMarkdown`.
 * - Lọc an toàn đường dẫn liên kết (`safeLinkHref`) và dữ liệu ảnh Markdown (`markdownImage`)
 *   để ngăn XSS và URL không hợp lệ.
 */

import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdown } from '../lib/markdown';
import {
  keepsMarkdown,
  markdownImage,
  richTextExtensions,
  safeLinkHref,
} from '../lib/richText';

// Lưu danh sách các instance Editor đã tạo để huỷ sạch sẽ sau mỗi test, tránh rò rỉ bộ nhớ
const editors: Editor[] = [];

// Helper khởi tạo TipTap Editor với cấu hình extension của dự án và nội dung Markdown ban đầu
function load(markdown: string): Editor {
  const editor = new Editor({
    extensions: richTextExtensions(),
    content: markdown,
    contentType: 'markdown',
  });
  editors.push(editor);
  return editor;
}

// Huỷ toàn bộ editor sau mỗi test case
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));

// Nhóm test kiểm tra khả năng đọc, lưu trữ và bảo toàn Markdown của trình soạn thảo TipTap
describe('rich text editor keeps content as Markdown', () => {
  // Bài viết Markdown mẫu chứa đủ các định dạng đang được hỗ trợ trong trang quản trị
  const sample = [
    '## Lịch tẩy giun',
    '',
    'Mèo con **2 tuần** một lần, *sau đó* mỗi tháng. ~~Không~~ dùng thuốc người.',
    '',
    '### Mèo trưởng thành',
    '',
    '- Ba tháng một lần',
    '- Theo hướng dẫn bác sĩ',
    '',
    '1. Cân mèo',
    '2. Chọn liều',
    '',
    '> Thông tin tham khảo.',
    '',
    'Xem [bảng giá](https://example.com/gia).',
    '',
    '![Mèo con đang ăn](https://res.cloudinary.com/demo/image/upload/sample.jpg)',
  ].join('\n');

  // Đầu vào: văn bản Markdown mẫu đầy đủ định dạng
  // Hành động: nạp vào editor rồi xuất ngược ra Markdown và render cả hai bản thành HTML
  // Kết quả: HTML sau vòng lặp (round-trip) giống hệt HTML render từ Markdown gốc
  it('renders the same page after a round trip through the editor', () => {
    const out = load(sample).getMarkdown();
    expect(renderMarkdown(out)).toBe(renderMarkdown(sample));
  });

  // Đầu vào: văn bản Markdown mẫu
  // Hành động: nạp vào editor và duyệt toàn bộ cây tài liệu ProseMirror để gom tên các node và mark
  // Kết quả: tồn tại đầy đủ heading, bold, italic, strike, bulletList, orderedList, blockquote, link, image
  it('turns the loaded markdown into headings, lists, quote, link and image nodes', () => {
    const types = new Set<string>();
    load(sample).state.doc.descendants((node) => {
      types.add(node.type.name);
      node.marks.forEach((m) => types.add(m.type.name));
    });
    for (const t of [
      'heading',
      'bold',
      'italic',
      'strike',
      'bulletList',
      'orderedList',
      'blockquote',
      'link',
      'image',
    ])
      expect(types).toContain(t);
  });

  // Đầu vào: editor chứa một đoạn văn thường
  // Hành động: kiểm tra quyền bật tiêu đề mức 2 và mức 1 qua `editor.can().toggleHeading`
  // Kết quả: cho phép H2 nhưng từ chối H1 (vì H1 dành riêng cho tiêu đề trang để chuẩn SEO)
  it('offers only H2 and H3: a level-1 heading is not allowed by the editor', () => {
    const editor = load('Đoạn văn');
    expect(editor.can().toggleHeading({ level: 2 })).toBe(true);
    expect(editor.can().toggleHeading({ level: 1 })).toBe(false);
  });

  // Đầu vào: editor bất kỳ
  // Hành động: kiểm tra schema marks của editor
  // Kết quả: không có mark `underline` vì cú pháp Markdown chuẩn không lưu được gạch chân
  it('has no underline, which Markdown cannot store', () => {
    expect(load('x').schema.marks.underline).toBeUndefined();
  });

  // Đầu vào: chuỗi rỗng
  // Hành động: nạp vào editor rồi lấy lại Markdown và cắt khoảng trắng
  // Kết quả: trả về chuỗi rỗng ''
  it('returns an empty string for an empty editor', () => {
    expect(load('').getMarkdown().trim()).toBe('');
  });
});

// Nhóm test kiểm tra hàm phát hiện nội dung Markdown có thể mở bằng trình soạn thảo mà không mất dữ liệu hay không
describe('keepsMarkdown', () => {
  // Đầu vào: Markdown tiêu chuẩn (tiêu đề, danh sách, chữ đậm) hoặc chuỗi rỗng
  // Hành động: gọi keepsMarkdown
  // Kết quả: trả về true vì editor giữ nguyên được toàn bộ cấu trúc
  it('is true for content the editor holds without loss', () => {
    expect(keepsMarkdown('## Mục\n\n- một\n- **hai**\n')).toBe(true);
    expect(keepsMarkdown('')).toBe(true);
  });

  // Đầu vào: Markdown chứa bảng (table)
  // Hành động: gọi keepsMarkdown
  // Kết quả: trả về false vì editor không bật extension bảng và sẽ làm rớt nội dung bảng
  it('is false for a table, which the editor would drop', () => {
    expect(keepsMarkdown('| Tuổi | Lịch |\n| --- | --- |\n| 2 tháng | 2 tuần |\n')).toBe(false);
  });
});

// Nhóm test kiểm tra hàm chuẩn hoá và lọc an toàn URL liên kết trong trình soạn thảo
describe('safeLinkHref', () => {
  // Đầu vào: các đường dẫn hợp lệ (https, http có khoảng trắng, mailto, tel, tên miền thiếu scheme, đường dẫn nội bộ)
  // Hành động: gọi safeLinkHref
  // Kết quả: trả về URL đã chuẩn hoá sạch sẽ (tự thêm https:// khi thiếu giao thức)
  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['  http://example.com  ', 'http://example.com'],
    ['mailto:shop@example.com', 'mailto:shop@example.com'],
    ['tel:0901234567', 'tel:0901234567'],
    ['example.com/gia', 'https://example.com/gia'],
    ['/danh-muc/meo', '/danh-muc/meo'],
  ])('accepts %s', (raw, expected) => expect(safeLinkHref(raw)).toBe(expected));

  // Đầu vào: chuỗi rỗng, giao thức nguy hiểm (javascript:, data:, vbscript:), protocol-relative (//), ftp hoặc chữ thường
  // Hành động: gọi safeLinkHref
  // Kết quả: từ chối và trả về null
  it.each([
    '',
    '   ',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,x',
    'vbscript:x',
    '//evil.com',
    'ftp://x.com',
    'xin chào',
  ])('refuses %j', (raw) => expect(safeLinkHref(raw)).toBeNull());
});

// Nhóm test kiểm tra hàm tạo đối tượng ảnh chèn vào Markdown (lọc alt text và kiểm tra HTTPS)
describe('markdownImage', () => {
  // Đầu vào: văn bản mô tả (alt) có chứa dấu ngoặc vuông và URL ảnh HTTPS hợp lệ
  // Hành động: gọi markdownImage
  // Kết quả: loại bỏ/làm sạch ngoặc vuông trong alt để tránh vỡ cú pháp Markdown và giữ nguyên src
  it('escapes brackets in the alt text and keeps the url', () => {
    expect(markdownImage('Mèo [con]', 'https://x.test/a.jpg')).toEqual({
      src: 'https://x.test/a.jpg',
      alt: 'Mèo con',
    });
  });

  // Đầu vào: URL dùng giao thức javascript: hoặc http: không bảo mật
  // Hành động: gọi markdownImage
  // Kết quả: từ chối và trả về null
  it('refuses a non-https url', () => {
    expect(markdownImage('Mèo', 'javascript:alert(1)')).toBeNull();
    expect(markdownImage('Mèo', 'http://x.test/a.jpg')).toBeNull();
  });

  // Đầu vào: alt chỉ gồm khoảng trắng
  // Hành động: gọi markdownImage
  // Kết quả: từ chối và trả về null (bắt buộc ảnh phải có mô tả alt cho khả năng truy cập & SEO)
  it('refuses an empty alt', () => {
    expect(markdownImage('  ', 'https://x.test/a.jpg')).toBeNull();
  });
});

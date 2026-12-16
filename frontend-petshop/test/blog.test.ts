// [Giai đoạn 11 — Frontend Test: Blog, Báo giá, Liên hệ & Bản tin] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm tiện ích xử lý nội dung blog:
 * - `readingMinutes`: ước lượng thời gian đọc bài viết.
 * - `renderArticle`: chuyển Markdown sang HTML an toàn (chống XSS) và trích xuất mục lục (TOC).
 * - `postCategories`: tổng hợp và sắp xếp danh sách danh mục có bài viết.
 */

import { describe, expect, it } from 'vitest';
import { postCategories, readingMinutes, renderArticle } from '../lib/blog';
import type { BlogPost } from '../lib/types';

// Nhóm kiểm thử ước lượng số phút đọc bài viết
describe('readingMinutes', () => {
  // Bối cảnh: chuỗi rỗng, đoạn ngắn 150 từ và đoạn dài 1000 từ
  // Hành động: gọi `readingMinutes` với từng độ dài nội dung
  // Mong đợi: tính theo tốc độ khoảng 200 từ/phút và luôn tối thiểu là 1 phút
  it('estimates at about 200 words a minute, never below one', () => {
    expect(readingMinutes('')).toBe(1);
    expect(readingMinutes('chó '.repeat(150))).toBe(1);
    expect(readingMinutes('mèo '.repeat(1000))).toBe(5);
  });

  // Bối cảnh: nội dung chỉ gồm các ký hiệu cú pháp Markdown lặp lại nhiều lần
  // Hành động: gọi `readingMinutes`
  // Mong đợi: bỏ qua các ký hiệu Markdown khi đếm từ nên kết quả vẫn là 1 phút
  it('ignores Markdown syntax when counting', () => {
    expect(readingMinutes('## ### ** __ > - '.repeat(500))).toBe(1);
  });
});

// Nhóm kiểm thử render bài viết Markdown kèm tạo mục lục (TOC) và lọc mã độc XSS
describe('renderArticle', () => {
  const md = '# Tiêu đề\n\nMở đầu.\n\n## Mèo con dưới 6 tháng?\n\nA.\n\n### Chi tiết\n\n## Dấu hiệu mèo bị giun?\n\nB.\n\n## Dấu hiệu mèo bị giun?\n\nC.';

  // Bối cảnh: bài viết Markdown có H1, nhiều H2 (gồm 2 H2 trùng tiêu đề) và H3
  // Hành động: gọi `renderArticle(md)` và kiểm tra mảng `toc`
  // Mong đợi: chỉ lấy các tiêu đề H2 theo đúng thứ tự, tự sinh slug `id` tiếng Việt và thêm hậu tố `-2` khi trùng
  it('builds a table of contents from the H2 headings only, in order', () => {
    expect(renderArticle(md).toc).toEqual([
      { id: 'muc-meo-con-duoi-6-thang', text: 'Mèo con dưới 6 tháng?' },
      { id: 'muc-dau-hieu-meo-bi-giun', text: 'Dấu hiệu mèo bị giun?' },
      { id: 'muc-dau-hieu-meo-bi-giun-2', text: 'Dấu hiệu mèo bị giun?' },
    ]);
  });

  // Bối cảnh: cùng nội dung Markdown ở trên
  // Hành động: gọi `renderArticle(md)` và kiểm tra chuỗi `html` đầu ra
  // Mong đợi: các thẻ `<h2>` trong HTML mang đúng `id` khớp với mục lục để bấm liên kết nhảy đúng vị trí, còn `<h3>` giữ bình thường
  it('puts the same ids on the rendered H2 so the links land', () => {
    const { html } = renderArticle(md);

    expect(html).toContain(
      '<h2 id="muc-meo-con-duoi-6-thang">Mèo con dưới 6 tháng?</h2>',
    );
    expect(html).toContain('<h2 id="muc-dau-hieu-meo-bi-giun-2">');
    expect(html).toContain('<h3>Chi tiết</h3>');
  });

  // Bối cảnh: nội dung Markdown bị chèn mã độc XSS trong thẻ `<img>` và `<script>`
  // Hành động: gọi `renderArticle`
  // Mong đợi: HTML đầu ra bị loại bỏ hoàn toàn `onerror`/`<script>`, và văn bản trong mục lục không còn thẻ HTML
  it('is still sanitised', () => {
    const { html, toc } = renderArticle(
      '## <img src=x onerror=alert(1)>Hi\n\n<script>alert(1)</script>',
    );

    expect(html).not.toMatch(/onerror|<script/i);
    expect(toc[0].text).not.toMatch(/</);
  });
});

// Nhóm kiểm thử tổng hợp danh mục bài viết từ danh sách blog
describe('postCategories', () => {
  // Helper tạo nhanh bài viết rút gọn chỉ gồm id và category
  const post = (
    id: string,
    category: { id: string; name: string; slug: string } | null,
  ) => ({ id, category } as unknown as BlogPost);

  // Bối cảnh: 4 bài viết gồm 2 bài "Sức khoẻ", 1 bài "Dinh dưỡng" và 1 bài không gắn danh mục (`null`)
  // Hành động: gọi `postCategories`
  // Mong đợi: bỏ qua bài không có danh mục, đếm đúng số bài mỗi danh mục và sắp xếp giảm dần theo số lượng
  it('lists only categories that have posts, most used first', () => {
    const cats = postCategories([
      post('1', { id: 'a', name: 'Dinh dưỡng', slug: 'dinh-duong' }),
      post('2', { id: 'b', name: 'Sức khoẻ', slug: 'suc-khoe' }),
      post('3', { id: 'b', name: 'Sức khoẻ', slug: 'suc-khoe' }),
      post('4', null),
    ]);

    expect(cats).toEqual([
      { name: 'Sức khoẻ', slug: 'suc-khoe', count: 2 },
      { name: 'Dinh dưỡng', slug: 'dinh-duong', count: 1 },
    ]);
  });
});

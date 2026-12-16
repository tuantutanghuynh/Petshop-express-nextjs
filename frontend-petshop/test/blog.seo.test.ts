// [Giai đoạn 11 — Frontend Test: Blog, Báo giá, Liên hệ & Bản tin] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử hàm tạo dữ liệu có cấu trúc JSON-LD (`BlogPosting`) phục vụ SEO cho trang chi tiết bài viết.
 *
 * Tại sao cần kiểm tra:
 * Schema `BlogPosting` phải mô tả đúng thông tin hiển thị trên trang: dùng tên tác giả thật nếu có,
 * nếu không thì dự phòng bằng tên cửa hàng dạng `Organization` (tuyệt đối không để sót tên cũ "Miniecom"),
 * đồng thời loại bỏ URL ảnh ngoài danh sách được phép và xử lý an toàn khi thiếu ngày xuất bản.
 */

import { describe, expect, it } from 'vitest';
import { blogPostingJsonLd } from '../lib/seo/structuredData';
import type { BlogPost } from '../lib/types';

const BASE = 'https://example.vn';

// Helper tạo nhanh một bài viết blog mẫu, cho phép ghi đè từng trường cần kiểm thử
const post = (over: Partial<BlogPost>): BlogPost => ({
  id: 'p1',
  title: 'Bao lâu tẩy giun cho mèo một lần?',
  slug: 'tay-giun-cho-meo',
  excerpt: 'Lịch tẩy giun theo tuổi.',
  content: '# x',
  coverImageUrl: 'https://res.cloudinary.com/demo/a.jpg',
  status: 'published',
  seoTitle: null,
  seoDescription: null,
  publishedAt: '2026-10-01T00:00:00.000Z',
  createdAt: '2026-09-30T00:00:00.000Z',
  updatedAt: '2026-10-12T00:00:00.000Z',
  author: { id: 'u1', fullName: 'Trần Hà' },
  ...over,
});

// Nhóm kiểm thử sinh đối tượng JSON-LD cho bài viết blog
describe('blogPostingJsonLd', () => {
  // Bối cảnh: bài viết đầy đủ tiêu đề, mô tả, ảnh bìa hợp lệ, ngày đăng/cập nhật và tác giả
  // Hành động: gọi `blogPostingJsonLd(BASE, post({}))`
  // Mong đợi: trả về object JSON-LD `BlogPosting` đầy đủ thông tin, đúng URL, tác giả dạng `Person` và nhà xuất bản là shop
  it('describes the article with real dates, image, author and publisher', () => {
    expect(blogPostingJsonLd(BASE, post({}))).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Bao lâu tẩy giun cho mèo một lần?',
      description: 'Lịch tẩy giun theo tuổi.',
      url: `${BASE}/blog/tay-giun-cho-meo`,
      mainEntityOfPage: `${BASE}/blog/tay-giun-cho-meo`,
      datePublished: '2026-10-01T00:00:00.000Z',
      dateModified: '2026-10-12T00:00:00.000Z',
      image: ['https://res.cloudinary.com/demo/a.jpg'],
      inLanguage: 'vi',
      author: { '@type': 'Person', name: 'Trần Hà' },
      publisher: {
        '@type': 'Organization',
        name: 'Woofle & Meowcaron',
        url: BASE,
      },
    });
  });

  // Bối cảnh: bài viết không có thông tin tác giả (`author: undefined`)
  // Hành động: gọi `blogPostingJsonLd`
  // Mong đợi: dùng tên cửa hàng (`Organization`) làm tác giả dự phòng và không hề chứa chuỗi cũ "Miniecom"
  it('falls back to the shop as author, never "Miniecom"', () => {
    const ld = blogPostingJsonLd(BASE, post({ author: undefined }));

    expect(ld.author).toEqual({
      '@type': 'Organization',
      name: 'Woofle & Meowcaron',
      url: BASE,
    });
    expect(JSON.stringify(ld)).not.toMatch(/miniecom/i);
  });

  // Bối cảnh: ảnh bìa thuộc domain lạ mà `next/image` không hỗ trợ và `publishedAt` bị `null`
  // Hành động: gọi `blogPostingJsonLd`
  // Mong đợi: bỏ trường `image` khỏi JSON-LD và lấy `createdAt` làm ngày xuất bản dự phòng (`datePublished`)
  it('leaves out an image next/image cannot serve and a missing publish date', () => {
    const ld = blogPostingJsonLd(
      BASE,
      post({
        coverImageUrl: 'https://evil.example/x.jpg',
        publishedAt: null,
      }),
    );

    expect(ld).not.toHaveProperty('image');
    // Dùng createdAt làm giá trị dự phòng khi thiếu publishedAt
    expect(ld.datePublished).toBe('2026-09-30T00:00:00.000Z');
  });
});

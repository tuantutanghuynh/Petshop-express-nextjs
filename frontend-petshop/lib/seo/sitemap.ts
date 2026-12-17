// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Tạo danh sách URL cho sitemap.xml của cửa hàng.

import type { MetadataRoute } from 'next';
import { categoryPath, productPath } from './structuredData';

// Thông tin tối thiểu của bài viết dùng để xuất sitemap.
export type SitemapPost = {
  slug: string;
  updatedAt: string;
};

// Dữ liệu danh mục sản phẩm và các trang nội dung đưa vào sitemap.
export type SitemapCatalog = {
  products: { slug: string; updatedAt: string }[];
  categories: { slug: string }[];
  // Các trang nội dung chủ shop đã viết (giới thiệu, chính sách); trang trống trả 404 sẽ không đưa vào.
  pages?: string[];
};

// Khởi tạo từ Giai đoạn 7 với các trang tĩnh, sau đó mở rộng thêm URL động ở Giai đoạn 10 (danh mục/sản phẩm) và 11 (blog/chính sách).
const STATIC_PATHS = ['', '/san-pham', '/blog', '/gallery', '/lien-he'];

// Xây dựng các mục cho sitemap.xml.
// Chỉ gán lastModified khi có thời điểm cập nhật thật (updatedAt của bài viết hoặc sản phẩm).
// Không đóng dấu thời gian hiện tại cho mọi URL vì crawler sẽ nhận ra mọi trang đều đổi sau mỗi lần build
// và bỏ qua trường lastModified. Danh mục không có cột updatedAt nên để trống; không liệt kê URL phân trang (?page=N).
export function buildSitemap(
  base: string,
  posts: SitemapPost[],
  catalog: SitemapCatalog = { products: [], categories: [] },
): MetadataRoute.Sitemap {
  return [
    // [Giai đoạn 7] Các trang tĩnh cốt lõi
    ...STATIC_PATHS.map((path) => ({
      url: `${base}${path}`,
    })),
    // [Giai đoạn 11] Các trang Giới thiệu & Chính sách đã có nội dung
    ...(catalog.pages ?? []).map((path) => ({
      url: `${base}${path}`,
    })),
    // [Giai đoạn 10] Danh mục & sản phẩm đang bán
    ...catalog.categories.map((c) => ({
      url: `${base}${categoryPath(c.slug)}`,
    })),
    ...catalog.products.map((p) => ({
      url: `${base}${productPath(p.slug)}`,
      lastModified: p.updatedAt,
    })),
    // [Giai đoạn 11] Bài viết blog đã xuất bản
    ...posts.map((p) => ({
      url: `${base}/blog/${encodeURIComponent(p.slug)}`,
      lastModified: p.updatedAt,
    })),
  ];
}

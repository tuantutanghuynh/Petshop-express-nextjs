// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Tạo sitemap động cho công cụ tìm kiếm gồm bài viết, sản phẩm, danh mục và các trang nội dung.
import type { MetadataRoute } from 'next';
import {
  buildSitemap,
  type SitemapCatalog,
  type SitemapPost,
} from '../lib/seo/sitemap';
import { siteUrl } from '../lib/site';
import { getAllProductEntries, getShopCategoryList } from '../services/catalog';
import { getAllPostEntries, getContentPages } from '../services/content';

// Mặc định sitemap.ts bị cache tĩnh; cần đặt revalidate để bài viết/sản phẩm mới xuất hiện
// sau mỗi chu kỳ mà không phải đợi lần build tiếp theo.
export const revalidate = 3600;

// Thu thập URL từ các nguồn dữ liệu và ghép thành danh sách sitemap chuẩn cho Next.js.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Mỗi nguồn lỗi độc lập: khi API gặp sự cố, sitemap vẫn liệt kê phần lấy được thay vì trả
  // lỗi 500 (khiến crawler bỏ cả file). Lỗi được ghi log và sẽ tự thử lại ở lần revalidate sau.
  const [[postsRes, productsRes, categoriesRes], pages] = await Promise.all([
    Promise.allSettled([
      getAllPostEntries(),
      getAllProductEntries(),
      getShopCategoryList(),
    ]),
    getContentPages(), // không bao giờ ném lỗi
  ]);

  // Trích xuất kết quả từ PromiseSettledResult; ghi log lỗi và dùng giá trị dự phòng nếu thất bại.
  const pick = <T,>(
    r: PromiseSettledResult<T>,
    label: string,
    fallback: T,
  ): T => {
    if (r.status === 'fulfilled') {
      return r.value;
    }
    console.error(`sitemap: could not load ${label}`, r.reason);
    return fallback;
  };

  const posts: SitemapPost[] = pick(postsRes, 'blog posts', []);
  const catalog: SitemapCatalog = {
    products: pick(productsRes, 'products', []),
    categories: pick(categoriesRes, 'categories', []),
    pages: pages.map((p) => p.path),
  };

  return buildSitemap(siteUrl(), posts, catalog);
}

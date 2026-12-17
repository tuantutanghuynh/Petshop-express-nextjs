// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 8/11] Xem: docs/REBUILD_INDEX.md
// Dịch vụ đọc dữ liệu danh mục, sản phẩm và đánh giá công khai cho storefront.
// Mọi request đều dùng cache ISR của Next.js (5 phút) kèm cache tag để giảm tải cho Express API;
// lỗi không bị nuốt để lúc build báo lỗi rõ ràng, còn lúc revalidate nền Next vẫn phục vụ bản cũ hợp lệ.

import { ApiRequestError, apiFetch } from '../lib/apiClient';
import { DEFAULT_SORT, type ProductSort } from '../lib/catalogParams';
import { BRAND_SLUG } from '../lib/site';
import {
  buildCategoryTree,
  categoryTrail,
  flattenTree,
  type CategoryNode,
} from '../lib/categoryTree';
import { reviewsApiPath } from '../lib/reviews';
import type {
  Category,
  PageMeta,
  Product,
  PublicReview,
  ReviewSummary,
} from '../lib/types';

const REVALIDATE_SECONDS = 300;
// Giới hạn pageSize tối đa phía backend cho GET /products.
const MAX_PAGE_SIZE = 50;
// Số sản phẩm hiển thị mặc định trên mỗi trang danh mục / tìm kiếm.
export const CATEGORY_PAGE_SIZE = 24;

// Tạo cấu hình cache ISR kèm danh sách tag để trang quản trị có thể revalidate khi dữ liệu thay đổi.
const cached = (tags: string[]) => ({
  next: { revalidate: REVALIDATE_SECONDS, tags },
});

// Dữ liệu phân trang danh sách sản phẩm trả về cho các trang danh mục và tìm kiếm.
export type ProductPage = {
  products: Product[];
  total: number;
};

// Lấy một trang sản phẩm đang bán thuộc danh mục (backend tự gom cả danh mục con),
// có thể lọc thêm theo từ khóa hoặc thương hiệu nổi bật từ mega menu.
// Nếu danh mục không tồn tại sẽ trả về trang rỗng để nơi gọi tự quyết định có trả 404 hay không.
async function listProducts(
  categorySlug: string,
  page: number,
  pageSize: number,
  options: { sort?: ProductSort; q?: string; brand?: string } = {},
): Promise<ProductPage> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    categorySlug,
  });

  if (options.sort && options.sort !== DEFAULT_SORT) {
    params.set('sort', options.sort);
  }
  if (options.q) {
    params.set('q', options.q);
  }
  if (options.brand) {
    params.set('brand', options.brand);
  }

  try {
    const { data, meta } = await apiFetch<Product[], PageMeta>(
      `/products?${params}`,
      cached(['products']),
    );
    return { products: data, total: meta.total };
  } catch (err) {
    if (err instanceof ApiRequestError && err.code === 'CATEGORY_NOT_FOUND') {
      return { products: [], total: 0 };
    }
    throw err;
  }
}

// ---- [Giai đoạn 9 — Trang chủ] Lấy sản phẩm mới nhất ----
// Lấy danh sách sản phẩm mới nhất của shop (dùng cho trang chủ).
export async function getNewestProducts(limit: number): Promise<Product[]> {
  return (await listProducts(BRAND_SLUG, 1, limit)).products;
}

// ---- [Giai đoạn 10 — Danh mục, Tất cả sản phẩm & Tìm kiếm] ----
// Lấy một trang sản phẩm thuộc một danh mục cụ thể, hỗ trợ sắp xếp và lọc theo thương hiệu.
export function getCategoryProducts(
  categorySlug: string,
  page: number,
  sort: ProductSort = DEFAULT_SORT,
  brand?: string,
): Promise<ProductPage> {
  return listProducts(categorySlug, page, CATEGORY_PAGE_SIZE, { sort, brand });
}

// Lấy toàn bộ sản phẩm của shop (gốc thương hiệu bao gồm mọi danh mục bên dưới) cho trang /san-pham.
export function getAllShopProducts(
  page: number,
  sort: ProductSort = DEFAULT_SORT,
): Promise<ProductPage> {
  return listProducts(BRAND_SLUG, page, CATEGORY_PAGE_SIZE, { sort });
}

// Tìm kiếm sản phẩm không phân biệt dấu trong phạm vi shop;
// tham số `category` (nếu chọn từ ô tìm kiếm trên header) dùng để thu hẹp phạm vi tìm kiếm.
export function searchProducts(
  q: string,
  page: number,
  sort: ProductSort = DEFAULT_SORT,
  category?: string,
): Promise<ProductPage> {
  return listProducts(category ?? BRAND_SLUG, page, CATEGORY_PAGE_SIZE, {
    q,
    sort,
  });
}

// ---- [Giai đoạn 9 — Cây danh mục dùng cho Header, Mega Menu & Trang chủ] ----
// Lấy toàn bộ danh mục phẳng từ API (gồm cả danh mục thuộc storefront khác trong cùng DB).
async function getAllCategories(): Promise<Category[]> {
  const { data } = await apiFetch<Category[]>(
    '/categories',
    cached(['categories']),
  );
  return data;
}

// Dựng cây danh mục của riêng shop (các nhánh con dưới gốc thương hiệu, sắp theo sortOrder).
export async function getShopCategoryTree(): Promise<CategoryNode[]> {
  return buildCategoryTree(await getAllCategories(), BRAND_SLUG);
}

// Lấy các danh mục cấp 1 (Chó, Mèo) kèm cây con cho header, footer, trang chủ và bộ lọc tìm kiếm.
export async function getShopCategories(): Promise<CategoryNode[]> {
  return getShopCategoryTree();
}

// Làm phẳng toàn bộ cây danh mục của shop theo thứ tự cha trước con sau (dùng cho sitemap và kiểm tra quyền sở hữu sản phẩm).
export async function getShopCategoryList(): Promise<CategoryNode[]> {
  return flattenTree(await getShopCategoryTree());
}

// Tìm một danh mục bất kỳ cấp nào thuộc cây của shop theo slug.
// Database dùng chung với storefront khác (thương hiệu gốm cũ), nên slug không thuộc shop phải trả null để trang đáp 404.
export async function getShopCategory(
  slug: string,
): Promise<CategoryNode | null> {
  return (await getShopCategoryList()).find((c) => c.slug === slug) ?? null;
}

// Lấy đường dẫn breadcrumb từ danh mục loài tới danh mục đích; trả về [] nếu slug không thuộc shop.
export async function getCategoryTrail(slug: string): Promise<CategoryNode[]> {
  return categoryTrail(await getShopCategoryTree(), slug);
}

// ---- [Giai đoạn 10 — Chi tiết sản phẩm & Redirect 308 slug cũ] ----
// Tra cứu slug hiện tại của một danh mục đã bị đổi tên (ADR-017); trả về null nếu slug chưa từng tồn tại.
export async function resolveCategorySlug(
  slug: string,
): Promise<string | null> {
  try {
    const { data } = await apiFetch<{ slug: string }>(
      `/categories/resolve/${encodeURIComponent(slug)}`,
      cached(['categories']),
    );
    return data.slug;
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// Tra cứu slug hiện tại của một sản phẩm đang bán đã bị đổi tên (ADR-018); trả về null nếu chưa từng tồn tại.
export async function resolveProductSlug(slug: string): Promise<string | null> {
  try {
    const { data } = await apiFetch<{ slug: string }>(
      `/products/resolve/${encodeURIComponent(slug)}`,
      cached(['products']),
    );
    return data.slug;
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// Lấy chi tiết sản phẩm; trả về null nếu không tồn tại, ngừng bán (API trả 404) hoặc thuộc storefront khác.
export async function getShopProduct(slug: string): Promise<Product | null> {
  let product: Product;

  try {
    ({ data: product } = await apiFetch<Product>(
      `/products/${encodeURIComponent(slug)}`,
      cached(['products', `product:${slug}`]),
    ));
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) {
      return null;
    }
    throw err;
  }

  // Đảm bảo sản phẩm thuộc danh mục của shop hiện tại, tránh hiển thị nhầm hàng của storefront khác.
  const isOurs = (await getShopCategoryList()).some(
    (c) => c.id === product.category.id,
  );
  return isOurs ? product : null;
}

// ---- [Giai đoạn 7 / 10 — Sitemap sản phẩm] ----
// Duyệt toàn bộ các trang sản phẩm đang bán (do API giới hạn 50 bản ghi/trang) để lấy slug và updatedAt cho sitemap.
export async function getAllProductEntries(): Promise<
  { slug: string; updatedAt: string }[]
> {
  const out: { slug: string; updatedAt: string }[] = [];

  for (let page = 1; ; page += 1) {
    const { products, total } = await listProducts(
      BRAND_SLUG,
      page,
      MAX_PAGE_SIZE,
    );
    out.push(...products.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })));

    if (products.length === 0 || page * MAX_PAGE_SIZE >= total) {
      return out;
    }
  }
}

// ---- [Giai đoạn 10 — Đánh giá sản phẩm công khai (ADR-027)] ----
// Dữ liệu đánh giá công khai kèm thống kê tổng hợp cho trang chi tiết sản phẩm.
export type ProductReviewsPage = {
  items: PublicReview[];
  total: number;
  summary: ReviewSummary;
};

const NO_REVIEWS: ProductReviewsPage = {
  items: [],
  total: 0,
  summary: {
    count: 0,
    average: 0,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    withImages: 0,
  },
};

// Lấy trang đầu tiên các đánh giá đã duyệt để render sẵn HTML trang sản phẩm (ADR-027).
// Dùng chung tag `product:<slug>` để tự làm mới khi admin duyệt/ẩn đánh giá;
// vì là khối tùy chọn nên khi lỗi chỉ ghi log và trả dữ liệu rỗng để không làm sập trang sản phẩm.
export async function getProductReviews(
  slug: string,
): Promise<ProductReviewsPage> {
  try {
    const { data, meta } = await apiFetch<
      PublicReview[],
      PageMeta & { summary: ReviewSummary }
    >(reviewsApiPath(slug, {}), cached(['reviews', `product:${slug}`]));

    return {
      items: data,
      total: meta?.total ?? data.length,
      summary: meta?.summary ?? NO_REVIEWS.summary,
    };
  } catch (err) {
    console.error('getProductReviews: could not load reviews', err);
    return NO_REVIEWS;
  }
}

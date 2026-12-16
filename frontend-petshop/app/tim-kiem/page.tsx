// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang tìm kiếm sản phẩm nội bộ, hỗ trợ lọc theo danh mục, sắp xếp và phân trang.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProductGrid } from '../../components/product/ProductGrid';
import { SortLinks } from '../../components/product/SortLinks';
import { SearchForm } from '../../components/search/SearchForm';
import { EmptyState } from '../../components/ui/EmptyState';
import { Pagination } from '../../components/ui/Pagination';
import {
  listHref,
  parseCategoryParam,
  parseSearchQuery,
  parseSortParam,
} from '../../lib/catalogParams';
import { pageCount, parsePageParam } from '../../lib/pagination';
import {
  CATEGORY_PAGE_SIZE,
  getShopCategories,
  searchProducts,
} from '../../services/catalog';

// Kết quả tìm kiếm nội bộ sinh ra vô số trang nội dung mỏng nên không bao giờ index
// (theo seo.md) và đã được chặn trong robots.txt.
export const metadata: Metadata = {
  title: 'Tìm kiếm',
  robots: { index: false, follow: true },
};

type Props = {
  searchParams: Promise<{
    q?: string | string[];
    page?: string | string[];
    sort?: string | string[];
    'danh-muc'?: string | string[];
  }>;
};

// Xử lý tham số tìm kiếm, kiểm tra danh mục hợp lệ của shop và hiển thị danh sách kết quả.
export default async function SearchPage({ searchParams }: Props) {
  const {
    q: rawQ,
    page: rawPage,
    sort: rawSort,
    'danh-muc': rawCategory,
  } = await searchParams;

  const q = parseSearchQuery(rawQ);
  const page = parsePageParam(rawPage);
  const sort = parseSortParam(rawSort);
  const categorySlug = parseCategoryParam(rawCategory);

  if (page === null || sort === null || categorySlug === null) {
    notFound();
  }

  const categories = await getShopCategories();

  // Chỉ chấp nhận danh mục thuộc cửa hàng này; slug của storefront khác không phải bộ lọc hợp lệ.
  const category = categorySlug
    ? categories.find((c) => c.slug === categorySlug)
    : undefined;

  if (categorySlug && !category) {
    notFound();
  }

  const typed = typeof rawQ === 'string' ? rawQ.trim() : '';
  const result = q ? await searchProducts(q, page, sort, category?.slug) : null;
  const totalPages = result ? pageCount(result.total, CATEGORY_PAGE_SIZE) : 1;

  // Số trang vượt quá tổng số trang kết quả thì trả về 404.
  if (result && result.total > 0 && page > totalPages) {
    notFound();
  }

  return (
    <main id="main" className="mx-auto min-h-dvh max-w-page px-4 md:px-6 py-6">
      <h1 className="mb-4 text-2xl font-extrabold">
        {q
          ? `Kết quả cho “${q}”${category ? ` trong ${category.name}` : ''}`
          : 'Tìm kiếm'}
      </h1>
      <div className="mb-6 max-w-2xl">
        <SearchForm
          defaultValue={typed}
          categories={categories}
          defaultCategory={category?.slug}
        />
      </div>

      {!q && typed && (
        <p role="status" className="text-sm text-pink-ink">Nhập ít nhất 2 ký tự để tìm.</p>
      )}
      {result && (
        <section aria-labelledby="results-title">
          <h2 id="results-title" className="sr-only">Sản phẩm tìm thấy</h2>
          {result.total === 0 ? (
            <EmptyState message="Không tìm thấy sản phẩm phù hợp. Thử từ khoá ngắn hơn, ví dụ “pate” hoặc “hạt mèo”." />
          ) : (
            <>
              <p className="mb-3 text-sm text-muted">{result.total} sản phẩm</p>
              {result.total > 1 && (
                <div className="mb-4">
                  <SortLinks
                    current={sort}
                    hrefFor={(s) =>
                      listHref('/tim-kiem', {
                        q: q ?? undefined,
                        category: category?.slug,
                        sort: s,
                      })
                    }
                  />
                </div>
              )}
              <ProductGrid products={result.products} />
              <Pagination
                hrefFor={(p) =>
                  listHref('/tim-kiem', {
                    q: q ?? undefined,
                    category: category?.slug,
                    sort,
                    page: p,
                  })
                }
                page={page}
                totalPages={totalPages}
              />
            </>
          )}
        </section>
      )}
    </main>
  );
}

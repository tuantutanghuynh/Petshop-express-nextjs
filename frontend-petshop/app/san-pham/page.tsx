// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang danh sách toàn bộ sản phẩm của cửa hàng (hỗ trợ sắp xếp và phân trang).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProductGrid } from '../../components/product/ProductGrid';
import { SortLinks } from '../../components/product/SortLinks';
import { JsonLd } from '../../components/seo/JsonLd';
import { Breadcrumb } from '../../components/ui/Breadcrumb';
import { EmptyState } from '../../components/ui/EmptyState';
import { Pagination } from '../../components/ui/Pagination';
import {
  DEFAULT_SORT,
  SORT_LABELS,
  listHref,
  parseSortParam,
} from '../../lib/catalogParams';
import { pageCount, parsePageParam } from '../../lib/pagination';
import { breadcrumbJsonLd, type Crumb } from '../../lib/seo/structuredData';
import { SITE_NAME, siteUrl } from '../../lib/site';
import { CATEGORY_PAGE_SIZE, getAllShopProducts } from '../../services/catalog';

// Mọi sản phẩm của cửa hàng (mục đích thương mại), áp dụng cùng quy tắc URL như trang danh mục.
type Props = {
  searchParams: Promise<{
    page?: string | string[];
    sort?: string | string[];
  }>;
};

const PATH = '/san-pham';
const TITLE = 'Tất cả sản phẩm';
const DESCRIPTION = `Thức ăn, pate, phụ kiện và đồ chăm sóc cho chó mèo tại ${SITE_NAME}.`;

// Tạo metadata SEO động theo trang và kiểu sắp xếp; không index các trang phụ hoặc đã sắp xếp.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  const page = parsePageParam(sp.page);
  const sort = parseSortParam(sp.sort);

  if (page === null || sort === null) {
    return { title: 'Không tìm thấy', robots: { index: false } };
  }

  const sorted = sort !== DEFAULT_SORT;
  return {
    title: [TITLE, sorted && SORT_LABELS[sort], page > 1 && `Trang ${page}`]
      .filter(Boolean)
      .join(' – '),
    description: DESCRIPTION,
    alternates: { canonical: sorted ? PATH : listHref(PATH, { page }) },
    ...((page > 1 || sorted) && { robots: { index: false, follow: true } }),
    openGraph: { title: TITLE, description: DESCRIPTION, url: PATH },
  };
}

// Trang hiển thị toàn bộ sản phẩm của cửa hàng kèm breadcrumb JSON-LD, bộ lọc sắp xếp và phân trang.
export default async function ProductsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const page = parsePageParam(sp.page);
  const sort = parseSortParam(sp.sort);

  // Tham số phân trang hoặc sắp xếp không hợp lệ thì trả về trang 404.
  if (page === null || sort === null) {
    notFound();
  }

  const { products, total } = await getAllShopProducts(page, sort);
  const totalPages = pageCount(total, CATEGORY_PAGE_SIZE);

  // Số trang vượt quá tổng số trang hiện có thì trả về 404.
  if (total > 0 && page > totalPages) {
    notFound();
  }

  const crumbs: Crumb[] = [
    { name: 'Trang chủ', path: '/' },
    { name: 'Sản phẩm' },
  ];

  return (
    <main id="main" className="mx-auto max-w-page px-4 pb-8 md:px-6">
      <JsonLd data={breadcrumbJsonLd(siteUrl(), crumbs)} />
      <Breadcrumb crumbs={crumbs} />
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="text-[clamp(1.6rem,1.3rem+1.4vw,2.25rem)] font-extrabold">{TITLE}</h1>
        <p className="text-sm text-muted">
          {total} sản phẩm{totalPages > 1 && ` · Trang ${page}/${totalPages}`}
        </p>
      </header>
      {total > 1 && (
        <div className="mb-4">
          <SortLinks current={sort} hrefFor={(s) => listHref(PATH, { sort: s })} />
        </div>
      )}
      <section aria-labelledby="list-title">
        <h2 id="list-title" className="sr-only">Danh sách sản phẩm</h2>
        {products.length === 0 ? (
          <EmptyState message="Sản phẩm đang được cập nhật — quay lại sớm nhé!" />
        ) : (
          <ProductGrid products={products} />
        )}
        <Pagination
          hrefFor={(p) => listHref(PATH, { sort, page: p })}
          page={page}
          totalPages={totalPages}
        />
      </section>
    </main>
  );
}

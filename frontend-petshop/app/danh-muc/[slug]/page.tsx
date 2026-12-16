// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang danh sách sản phẩm theo danh mục (/danh-muc/[slug]), hỗ trợ lọc thương hiệu, sắp xếp và phân trang.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { ProductGrid } from '../../../components/product/ProductGrid';
import { SortLinks } from '../../../components/product/SortLinks';
import { JsonLd } from '../../../components/seo/JsonLd';
import { Breadcrumb } from '../../../components/ui/Breadcrumb';
import { EmptyState } from '../../../components/ui/EmptyState';
import { Pagination } from '../../../components/ui/Pagination';
import {
  DEFAULT_SORT,
  SORT_LABELS,
  listHref,
  parseBrandParam,
  parseSortParam,
} from '../../../lib/catalogParams';
import { pageCount, parsePageParam } from '../../../lib/pagination';
import { categoryCrumbs } from '../../../lib/seo/categoryCrumbs';
import { breadcrumbJsonLd, categoryPath } from '../../../lib/seo/structuredData';
import { SITE_NAME, siteUrl } from '../../../lib/site';
import {
  CATEGORY_PAGE_SIZE,
  getCategoryProducts,
  getCategoryTrail,
  getShopCategory,
  resolveCategorySlug,
} from '../../../services/catalog';

// Danh sách sản phẩm theo danh mục. Mục đích tìm kiếm: thương mại (commercial).
type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    page?: string | string[];
    sort?: string | string[];
    'thuong-hieu'?: string | string[];
  }>;
};

// Tạo metadata SEO cho trang danh mục dựa trên bộ lọc thương hiệu, thứ tự sắp xếp và trang hiện tại.
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, { page: rawPage, sort: rawSort, 'thuong-hieu': rawBrand }] =
    await Promise.all([params, searchParams]);

  const category = await getShopCategory(slug);
  const page = parsePageParam(rawPage);
  const sort = parseSortParam(rawSort);
  const brand = parseBrandParam(rawBrand);

  if (!category || page === null || sort === null || brand === null) {
    return { title: 'Không tìm thấy', robots: { index: false } };
  }

  const path = categoryPath(category.slug);
  const description =
    category.description || `${category.name} cho chó mèo tại ${SITE_NAME}.`;
  const sorted = sort !== DEFAULT_SORT;
  const titleParts = [
    category.name,
    brand && `Thương hiệu ${brand}`,
    sorted && SORT_LABELS[sort],
    page > 1 && `Trang ${page}`,
  ].filter(Boolean);

  return {
    title: titleParts.join(' – '),
    description,
    // Danh sách đã sắp xếp lại hoặc lọc theo thương hiệu chỉ hiển thị lại sản phẩm của danh mục:
    // canonical trỏ về chính trang danh mục; từ trang 2 trở đi theo thứ tự mặc định thì tự canonical.
    // Tất cả các biến thể này đều không lập chỉ mục nhưng vẫn cho bot theo liên kết để khám phá sản phẩm.
    alternates: { canonical: sorted || brand ? path : listHref(path, { page }) },
    ...((page > 1 || sorted || brand) && { robots: { index: false, follow: true } }),
    openGraph: { title: category.name, description, url: path },
  };
}

// Hiển thị trang danh mục sản phẩm kèm danh mục con, bộ lọc thương hiệu, sắp xếp và phân trang.
export default async function CategoryPage({ params, searchParams }: Props) {
  const [{ slug }, { page: rawPage, sort: rawSort, 'thuong-hieu': rawBrand }] =
    await Promise.all([params, searchParams]);

  const page = parsePageParam(rawPage);
  const sort = parseSortParam(rawSort);
  const brand = parseBrandParam(rawBrand);
  const category = await getShopCategory(slug);

  if (!category) {
    // Giữ URL cũ vẫn hoạt động khi danh mục đổi tên: chuyển hướng 308 sang slug mới kèm đầy đủ tham số.
    const moved = await resolveCategorySlug(slug);
    if (moved && page !== null && sort !== null && brand !== null) {
      permanentRedirect(listHref(categoryPath(moved), { brand, sort, page }));
    }
    notFound();
  }

  if (page === null || sort === null || brand === null) {
    notFound();
  }

  const [{ products, total }, trail] = await Promise.all([
    getCategoryProducts(category.slug, page, sort, brand),
    getCategoryTrail(category.slug),
  ]);
  const totalPages = pageCount(total, CATEGORY_PAGE_SIZE);

  // Trang vượt quá tổng số trang sẽ trả 404; riêng trang 1 của danh mục chưa có sản phẩm vẫn hợp lệ để hiện trạng thái trống.
  if (page > totalPages) {
    notFound();
  }

  const path = categoryPath(category.slug);
  const crumbs = categoryCrumbs(trail.length > 0 ? trail : [category]);

  return (
    <main id="main" className="mx-auto max-w-page px-4 md:px-6 pb-8">
      <JsonLd data={breadcrumbJsonLd(siteUrl(), crumbs)} />
      <Breadcrumb crumbs={crumbs} />
      <header className="mb-6 flex flex-col gap-2">
        <h1 className="text-[clamp(1.6rem,1.3rem+1.4vw,2.25rem)] font-extrabold">
          {category.name}
        </h1>
        {category.description && (
          <p className="max-w-prose">{category.description}</p>
        )}
        {category.children.length > 0 && (
          <nav aria-label="Danh mục con">
            <ul className="flex flex-wrap gap-2">
              {category.children.map((c) => (
                <li key={c.id}>
                  <Link
                    href={categoryPath(c.slug)}
                    className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-4 text-sm font-bold text-ink hover:border-brand-ink"
                  >
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {brand && (
          <Link
            href={listHref(path, { sort })}
            className="inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-mint px-4 text-sm font-bold text-brand-deep"
          >
            Thương hiệu: {brand} <span aria-hidden="true">✕</span><span className="sr-only">(bỏ lọc thương hiệu)</span>
          </Link>
        )}
        <p className="text-sm text-muted">
          {total} sản phẩm{totalPages > 1 && ` · Trang ${page}/${totalPages}`}
        </p>
      </header>
      {total > 1 && (
        <div className="mb-4">
          <SortLinks
            current={sort}
            hrefFor={(s) => listHref(path, { brand, sort: s })}
          />
        </div>
      )}
      <section aria-labelledby="list-title">
        {/* Giữ cấu trúc đề mục h1 → h2 → h3 (tên sản phẩm) chuẩn cho trình đọc màn hình. */}
        <h2 id="list-title" className="sr-only">
          Sản phẩm trong danh mục {category.name}
        </h2>
        {products.length === 0 ? (
          <EmptyState
            message={
              brand
                ? `Chưa có sản phẩm ${brand} trong danh mục này.`
                : 'Danh mục này chưa có sản phẩm — quay lại sớm nhé!'
            }
          />
        ) : (
          <ProductGrid products={products} />
        )}
        <Pagination
          hrefFor={(p) => listHref(path, { brand, sort, page: p })}
          page={page}
          totalPages={totalPages}
        />
      </section>
    </main>
  );
}

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang chi tiết sản phẩm: hiển thị ảnh, biến thể, mô tả, thông số, đánh giá và sản phẩm liên quan.
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { BuyingPromises } from '../../../components/product/BuyingPromises';
import { FrequentlyBought } from '../../../components/product/FrequentlyBought';
import { ReviewSection } from '../../../components/reviews/ReviewSection';
import { ProductGallery } from '../../../components/product/ProductGallery';
import { ProductGrid } from '../../../components/product/ProductGrid';
import { SpecTable } from '../../../components/product/SpecTable';
import { VariantPicker } from '../../../components/product/VariantPicker';
import { JsonLd } from '../../../components/seo/JsonLd';
import { Breadcrumb } from '../../../components/ui/Breadcrumb';
import { excerptFromContent, renderMarkdown } from '../../../lib/markdown';
import { categoryCrumbs } from '../../../lib/seo/categoryCrumbs';
import {
  breadcrumbJsonLd,
  productJsonLd,
  productPath,
} from '../../../lib/seo/structuredData';
import { SITE_NAME, siteUrl } from '../../../lib/site';
import { imageSrc } from '../../../lib/storefront';
import {
  getCategoryProducts,
  getCategoryTrail,
  getProductReviews,
  getShopProduct,
  resolveProductSlug,
} from '../../../services/catalog';
import { getContentPages, getShopInfo } from '../../../services/content';

// Tham số định tuyến động của trang chi tiết sản phẩm (nhóm tìm kiếm mua hàng).
type Props = {
  params: Promise<{ slug: string }>;
};

// Số lượng sản phẩm cùng danh mục hiển thị ở khối gợi ý cuối trang.
const RELATED_COUNT = 4;

// Không pre-render sản phẩm lúc build; mỗi sản phẩm chỉ render ở lần truy cập đầu tiên rồi cache
// (ISR, làm mới theo data cache 5 phút). Nếu thiếu export này, route sẽ thành dynamic hoàn toàn:
// mỗi lượt xem đều gọi backend và metadata có thể bị stream vào <body> thay vì <head>.
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  return [];
}

// Tạo metadata SEO động (title, description, canonical, Open Graph) cho từng sản phẩm.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = await getShopProduct(slug);
  if (!product) {
    return {
      title: 'Không tìm thấy sản phẩm',
      robots: { index: false },
    };
  }

  // Bảng sản phẩm chưa có cột metaTitle / metaDescription (cần migration), nên tạm dùng tên
  // và đoạn trích đầu mô tả. Luôn phải trả về description vì trả undefined sẽ làm mất thẻ meta
  // thay vì kế thừa mô tả mặc định của site.
  const description = product.description
    ? excerptFromContent(product.description, 155)
    : `${product.name} tại ${SITE_NAME}.`;
  const path = productPath(product.slug);
  const image = imageSrc(product.images[0]?.url);

  return {
    title: product.name,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: product.name,
      description,
      url: path,
      ...(image && { images: [{ url: image }] }),
    },
  };
}

// Hiển thị toàn bộ thông tin chi tiết sản phẩm, chuyển hướng slug cũ và tải các khối phụ song song.
export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const product = await getShopProduct(slug);
  if (!product) {
    // Giữ hoạt động cho liên kết cũ khi sản phẩm bị đổi tên (ADR-018): chuyển hướng 308 tới slug mới.
    const moved = await resolveProductSlug(slug);
    if (moved) {
      permanentRedirect(productPath(moved));
    }
    notFound();
  }

  // Tải song song dữ liệu bổ trợ; các khối phụ đều xử lý lỗi mềm để không làm hỏng trang chính.
  const [shop, trail, related, pages, reviews] = await Promise.all([
    getShopInfo(),
    getCategoryTrail(product.category.slug).catch((err: unknown) => {
      // Nếu lỗi, breadcrumb sẽ chỉ hiển thị danh mục trực tiếp của sản phẩm.
      console.error('product page: could not load the category trail', err);
      return [];
    }),
    getCategoryProducts(product.category.slug, 1)
      .then((r) => r.products.filter((p) => p.id !== product.id).slice(0, RELATED_COUNT))
      .catch((err: unknown) => {
        // Khối gợi ý tuỳ chọn: trang sản phẩm vẫn hiển thị bình thường nếu danh sách này lỗi.
        console.error('product page: could not load related products', err);
        return [];
      }),
    getContentPages(), // không ném lỗi (trả mảng rỗng khi thất bại)
    getProductReviews(product.slug), // không ném lỗi (không có đánh giá khi thất bại)
  ]);

  // Chỉ gắn link chính sách dưới nút mua khi chủ shop đã tạo trang (tránh dẫn tới trang 404).
  const shippingPolicyPath =
    pages.find((p) => p.key === 'policy_giao-hang-doi-tra')?.path ?? null;

  const base = siteUrl();
  const crumbs = categoryCrumbs(
    trail.length > 0 ? trail : [product.category],
    product.name,
  );

  return (
    <main id="main" className="mx-auto max-w-page px-4 pb-8 max-md:pb-24 md:px-6">
      <JsonLd data={productJsonLd(base, product, reviews.items)} />
      <JsonLd data={breadcrumbJsonLd(base, crumbs)} />
      <Breadcrumb crumbs={crumbs} />

      <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
        <ProductGallery images={product.images} name={product.name} />
        <div className="flex min-w-0 flex-col gap-4">
          <h1 className="text-[clamp(1.5rem,1.2rem+1.2vw,2.1rem)] font-extrabold">
            {product.name}
          </h1>
          {product.brand && (
            <p className="text-sm text-muted">Thương hiệu: <span className="font-bold text-ink">{product.brand}</span></p>
          )}
          {product.variants.length > 0 ? (
            <VariantPicker
              variants={product.variants}
              phone={shop.phone}
              product={{ name: product.name, slug: product.slug }}
            />
          ) : (
            <p className="text-sm text-muted">Sản phẩm đang cập nhật giá.</p>
          )}
          <BuyingPromises shippingPolicyPath={shippingPolicyPath} zalo={shop.zalo} />
        </div>
      </div>

      {product.related && product.related.length > 0 && product.variants.length > 0 && (
        <FrequentlyBought
          main={{
            id: product.id,
            name: product.name,
            slug: product.slug,
            brand: product.brand,
            images: product.images,
            variants: product.variants,
          }}
          related={product.related}
        />
      )}

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {product.description && (
          <section aria-labelledby="desc-title">
            <h2 id="desc-title" className="mb-3 text-lg font-extrabold">Mô tả sản phẩm</h2>
            {/* Nội dung HTML đã được làm sạch trong renderMarkdown (lib/sanitize.ts). */}
            <div
              className="max-w-prose [&_a]:text-brand-ink [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-3 [&_ul]:list-disc"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(product.description) }}
            />
          </section>
        )}
        <SpecTable
          attributes={product.category.attributes ?? []}
          values={product.attributes}
        />
      </div>

      <ReviewSection
        productId={product.id}
        slug={product.slug}
        items={reviews.items}
        total={reviews.total}
        summary={reviews.summary}
      />

      {related.length > 0 && (
        <section aria-labelledby="related-title" className="mt-12">
          <h2 id="related-title" className="mb-4 text-xl font-extrabold">Cùng danh mục {product.category.name}</h2>
          <ProductGrid products={related} />
        </section>
      )}
    </main>
  );
}

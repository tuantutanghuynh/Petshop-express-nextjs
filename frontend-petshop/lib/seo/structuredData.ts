// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Các hàm tạo dữ liệu có cấu trúc JSON-LD (Schema.org) cho SEO.
// Mỗi schema chỉ mô tả đúng những gì đang hiển thị trên trang (.claude/rules/seo.md):
// giá là số nguyên VND thật, trạng thái tồn kho tính từ tồn kho trừ phần đang giữ chỗ,
// và toàn bộ đầu ra được truyền qua component <JsonLd> để escape an toàn.

import { excerptFromContent } from '../excerpt';
import { imageSrc, priceSummary } from '../storefront';
import { BRAND_LOGO } from '../brand';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE } from '../site';
import { averageOf } from '../reviews';
import type { BlogPost, Product, PublicReview } from '../types';

const IN_STOCK = 'https://schema.org/InStock';
const OUT_OF_STOCK = 'https://schema.org/OutOfStock';

// ---- [Giai đoạn 7 — Nền móng SEO] Các hàm tạo URL chuẩn ----
// Tạo đường dẫn tương đối cho trang chi tiết sản phẩm.
export function productPath(slug: string): string {
  return `/san-pham/${encodeURIComponent(slug)}`;
}

// Tạo đường dẫn tương đối cho trang chi tiết bài viết blog.
export function blogPath(slug: string): string {
  return `/blog/${encodeURIComponent(slug)}`;
}

// Tạo đường dẫn tương đối cho trang danh mục sản phẩm.
export function categoryPath(slug: string): string {
  return `/danh-muc/${encodeURIComponent(slug)}`;
}

// ---- [Giai đoạn 10 — Trang Sản phẩm & Đánh giá] Schema Product + Offer + AggregateRating ----
// Tạo schema Product JSON-LD cho trang sản phẩm.
// Tham số `reviews` chỉ gồm các đánh giá đã duyệt đang hiển thị (trang đầu tiên),
// và phần điểm đánh giá chỉ xuất hiện khi sản phẩm thực sự có đánh giá đã duyệt (ADR-027, .claude/rules/seo.md).
export function productJsonLd(
  base: string,
  product: Product,
  reviews: PublicReview[] = [],
): Record<string, unknown> {
  const url = `${base}${productPath(product.slug)}`;
  const summary = priceSummary(product.variants);
  const availability = summary && !summary.isOutOfStock ? IN_STOCK : OUT_OF_STOCK;
  const images = product.images
    .map((i) => imageSrc(i.url))
    .filter((u): u is string => u !== null);
  const prices = product.variants.map((v) => v.price);
  const single = product.variants.length === 1 ? product.variants[0] : null;

  // Một biến thể dùng Offer đơn; nhiều biến thể dùng AggregateOffer với khoảng giá thấp - cao.
  const offers = single
    ? {
        '@type': 'Offer',
        url,
        price: single.price,
        priceCurrency: 'VND',
        availability,
      }
    : {
        '@type': 'AggregateOffer',
        url,
        lowPrice: Math.min(...prices),
        highPrice: Math.max(...prices),
        offerCount: product.variants.length,
        priceCurrency: 'VND',
        availability,
      };

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    url,
    ...(product.description && { description: excerptFromContent(product.description, 300) }),
    ...(images.length > 0 && { image: images }),
    ...(single && { sku: single.sku }),
    ...(product.brand && { brand: { '@type': 'Brand', name: product.brand } }),
    ...(product.variants.length > 0 && { offers }),
    ...ratingJsonLd(product, reviews),
  };
}

const RATING_SCALE = { bestRating: 5, worstRating: 1 } as const;

// Tạo phần aggregateRating và danh sách review cho schema Product khi có đánh giá đã duyệt.
function ratingJsonLd(product: Product, reviews: PublicReview[]): Record<string, unknown> {
  const average = averageOf(product);
  if (average === null || !product.reviewCount) {
    return {};
  }

  return {
    aggregateRating: {
      '@type': 'AggregateRating',
      ratingValue: average,
      reviewCount: product.reviewCount,
      ...RATING_SCALE,
    },
    ...(reviews.length > 0 && {
      review: reviews.map((r) => ({
        '@type': 'Review',
        author: { '@type': 'Person', name: r.authorName },
        datePublished: r.createdAt.slice(0, 10),
        reviewBody: r.content,
        reviewRating: {
          '@type': 'Rating',
          ratingValue: r.rating,
          ...RATING_SCALE,
        },
      })),
    }),
  };
}

// ---- [Giai đoạn 7 — Nền móng SEO] Schema BreadcrumbList ----
// Một mục trong đường dẫn breadcrumb.
export type Crumb = {
  name: string;
  path?: string;
};

// Tạo schema BreadcrumbList JSON-LD; mục cuối là trang hiện tại nên không có trường `item` theo chuẩn Google.
export function breadcrumbJsonLd(base: string, crumbs: Crumb[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      ...(c.path && { item: `${base}${c.path}` }),
    })),
  };
}

// ---- [Giai đoạn 9 — Trang chủ] Schema Organization ----
// Tạo schema Organization cho trang chủ.
// Dùng file logo thương hiệu định dạng PNG theo khuyến nghị của công cụ tìm kiếm;
// chỉ thêm sameAs khi có liên kết mạng xã hội và chỉ thêm contactPoint khi có số điện thoại.
export function organizationJsonLd(
  base: string,
  shop: { socialLinks: string[]; phone?: string },
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${base}/#organization`,
    name: SITE_NAME,
    alternateName: SITE_TAGLINE,
    url: base,
    logo: `${base}${BRAND_LOGO.iconPng}`,
    description: SITE_DESCRIPTION,
    ...(shop.socialLinks.length > 0 && { sameAs: shop.socialLinks }),
    ...(shop.phone && {
      contactPoint: {
        '@type': 'ContactPoint',
        telephone: shop.phone,
        contactType: 'customer service',
        availableLanguage: 'vi',
      },
    }),
  };
}

// ---- [Giai đoạn 11 — Blog] Schema BlogPosting ----
// Tạo schema BlogPosting cho trang bài viết.
// Tác giả là người thật nếu bài có thông tin tác giả, ngược lại khai báo là cửa hàng (Organization)
// vì với nội dung sức khỏe (YMYL), bịa tên tác giả gây hại hơn là dùng tên tổ chức.
// Thứ tự lấy mô tả: seoDescription -> excerpt -> trích đoạn đầu nội dung.
export function blogPostingJsonLd(base: string, post: BlogPost): Record<string, unknown> {
  const url = `${base}${blogPath(post.slug)}`;
  const shop = { '@type': 'Organization', name: SITE_NAME, url: base };
  const image = imageSrc(post.coverImageUrl);

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.seoDescription || post.excerpt || excerptFromContent(post.content, 155),
    url,
    mainEntityOfPage: url,
    datePublished: post.publishedAt ?? post.createdAt,
    dateModified: post.updatedAt,
    ...(image && { image: [image] }),
    inLanguage: 'vi',
    author: post.author?.fullName
      ? { '@type': 'Person', name: post.author.fullName }
      : shop,
    publisher: shop,
  };
}

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Thẻ sản phẩm hiển thị trong lưới danh mục, tìm kiếm và trang chủ.

import Image from 'next/image';
import Link from 'next/link';
import { productPath } from '../../lib/seo/structuredData';
import { averageOf, formatRating } from '../../lib/reviews';
import { formatVnd, imageSrc, priceSummary } from '../../lib/storefront';
import { CardAction } from './CardAction';
import type { Product } from '../../lib/types';

// Ô sản phẩm: ảnh đầu tiên, thương hiệu, tên, giá thấp nhất (thêm "từ" khi các phân loại có giá khác nhau),
// nhãn giảm giá chỉ hiện khi compareAtPrice cao hơn giá bán, và nhãn "Hết hàng" tính từ tồn kho trừ phần giữ chỗ.
// Điểm sao chỉ tính từ đánh giá đã duyệt của người mua thật (ADR-027). Cả thẻ dùng một liên kết gắn ở tên sản phẩm
// (để trình đọc màn hình đọc đúng tên); nút hành động ở góc nằm riêng phía trên.
export function ProductCard({ product }: { product: Product }) {
  const summary = priceSummary(product.variants);
  const rating = averageOf(product);
  const cover = product.images[0];
  const src = imageSrc(cover?.url ?? product.variants[0]?.imageUrl);

  return (
    <article className="relative flex h-full flex-col gap-2 rounded-card bg-surface p-3 shadow-card transition-shadow hover:shadow-md">
      <div className="relative aspect-square overflow-hidden rounded-card bg-surface-alt">
        {src ? (
          <Image
            src={src}
            alt={cover?.altText || product.name}
            fill
            sizes="(min-width: 1280px) 240px, (min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw"
            className="object-cover"
          />
        ) : (
          <span aria-hidden="true" className="grid h-full place-items-center text-4xl">
            🐾
          </span>
        )}

        {summary?.discountPercent && (
          <span className="absolute top-2 left-2 rounded-full bg-pink px-2 py-0.5 text-xs font-bold text-white">
            -{summary.discountPercent}%
          </span>
        )}

        {summary?.isOutOfStock && (
          <span className="absolute top-2 right-2 rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-white">
            Hết hàng
          </span>
        )}
      </div>

      {/* Hiện thương hiệu trước vì khách thường so sánh theo hãng (Royal Canin, Me-O…); là text thường để link phủ cả thẻ. */}
      {product.brand && (
        <p className="truncate text-xs leading-[1.3] font-bold tracking-wide text-brand-ink uppercase">
          {product.brand}
        </p>
      )}

      <h3 className="line-clamp-2 text-sm font-bold">
        {/* Lớp giả ::after kéo rộng vùng bấm của liên kết phủ kín cả thẻ (chỉ 1 điểm tab, dễ bấm). */}
        <Link
          href={productPath(product.slug)}
          className="after:absolute after:inset-0 after:rounded-card"
        >
          {product.name}
        </Link>
      </h3>

      {rating !== null && (
        <p className="text-xs text-muted tabular-nums">
          <span aria-hidden="true" className="text-yellow">★</span> <span className="sr-only">Đánh giá </span><b className="text-ink">{formatRating(rating)}</b> ({product.reviewCount})
        </p>
      )}

      {summary && (
        <div className="mt-auto flex items-end justify-between gap-2">
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 tabular-nums">
            <span className="font-extrabold text-ink">
              {summary.hasRange && <small className="font-normal">từ </small>}
              {formatVnd(summary.price)}
            </span>
            {summary.compareAtPrice && (
              <s className="text-xs text-muted">{formatVnd(summary.compareAtPrice)}</s>
            )}
          </p>

          <CardAction
            productName={product.name}
            href={productPath(product.slug)}
            variantId={product.variants.length === 1 ? product.variants[0].id : null}
            isOutOfStock={summary.isOutOfStock}
            quoteItem={{
              variantId: product.variants[0].id,
              productName: product.name,
              label: '',
              price: summary.price,
              slug: product.slug,
            }}
          />
        </div>
      )}
    </article>
  );
}

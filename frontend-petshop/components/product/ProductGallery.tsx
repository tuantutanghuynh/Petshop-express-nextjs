// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Thư viện ảnh sản phẩm vuốt ngang bằng CSS scroll-snap trên trang chi tiết.

import Image from 'next/image';
import { imageSrc } from '../../lib/storefront';
import type { ProductImage } from '../../lib/types';

// Hiển thị danh sách ảnh sản phẩm vuốt ngang trên điện thoại chỉ dùng CSS scroll-snap (không cần thư viện carousel).
// Ảnh đầu tiên là phần tử LCP của trang nên chỉ riêng ảnh này được ưu tiên tải cao.
export function ProductGallery({
  images,
  name,
}: {
  images: ProductImage[];
  name: string;
}) {
  // Lọc các ảnh có URL hợp lệ trước khi render.
  const usable = images.flatMap((img) => {
    const src = imageSrc(img.url);
    return src ? [{ ...img, src }] : [];
  });

  if (usable.length === 0) {
    return (
      <div
        aria-hidden="true"
        className="grid aspect-square place-items-center rounded-panel bg-mint text-7xl"
      >
        🐾
      </div>
    );
  }

  return (
    <ul
      aria-label="Ảnh sản phẩm"
      className="flex snap-x snap-mandatory gap-3 overflow-x-auto"
    >
      {usable.map((img, i) => (
        <li
          key={img.id}
          className="relative aspect-square w-full shrink-0 snap-start overflow-hidden rounded-panel bg-surface-alt"
        >
          <Image
            src={img.src}
            alt={img.altText || `${name} — ảnh ${i + 1}`}
            fill
            sizes="(min-width: 1024px) 560px, 100vw"
            className="object-contain"
            {...(i === 0 ? { fetchPriority: 'high' as const } : {})}
          />
        </li>
      ))}
    </ul>
  );
}

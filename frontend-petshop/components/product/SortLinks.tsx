// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Thanh tuỳ chọn sắp xếp sản phẩm sử dụng liên kết URL thuần.

import Link from 'next/link';
import { PRODUCT_SORTS, SORT_LABELS, type ProductSort } from '../../lib/catalogParams';

// Các lựa chọn sắp xếp dạng link thuần: hoạt động không cần JavaScript, chia sẻ được URL,
// và mỗi khi đổi cách sắp xếp sẽ quay về trang 1.
export function SortLinks({
  current,
  hrefFor,
}: {
  current: ProductSort;
  hrefFor: (sort: ProductSort) => string;
}) {
  return (
    <nav aria-label="Sắp xếp" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Sắp xếp:</span>
      {PRODUCT_SORTS.map((sort) =>
        sort === current ? (
          <span
            key={sort}
            aria-current="true"
            className="inline-flex min-h-11 items-center rounded-full bg-brand-ink px-4 font-bold text-white"
          >
            {SORT_LABELS[sort]}
          </span>
        ) : (
          <Link
            key={sort}
            href={hrefFor(sort)}
            className="inline-flex min-h-11 items-center rounded-full border border-line px-4 font-bold text-ink hover:bg-mint"
          >
            {SORT_LABELS[sort]}
          </Link>
        ),
      )}
    </nav>
  );
}

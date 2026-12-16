// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Khối hiển thị danh sách sản phẩm nổi bật trên trang chủ cùng trạng thái lỗi và danh sách trống.

import type { Product } from '../../lib/types';
import { ProductCard } from '../product/ProductCard';
import { EmptyState } from '../ui/EmptyState';
import { SectionHeading } from '../ui/SectionHeading';

type Props = {
  products: Product[] | null;
};

// Render lưới sản phẩm nổi bật: null nghĩa là gọi API thất bại (hiện thông báo lỗi),
// còn mảng rỗng [] nghĩa là chưa có sản phẩm nào (hiện trạng thái trống).
export function FeaturedProducts({ products }: Props) {
  return (
    <section
      aria-labelledby="products-title"
      className="mx-auto max-w-page px-4 md:px-6 py-6"
    >
      <SectionHeading
        id="products-title"
        title="🐾 Sản phẩm nổi bật"
        moreHref="/san-pham"
      />
      {products === null ? (
        <EmptyState
          tone="error"
          message="Chưa tải được sản phẩm. Vui lòng thử lại sau ít phút."
        />
      ) : products.length === 0 ? (
        <EmptyState message="Sản phẩm đang được cập nhật — quay lại sớm nhé!" />
      ) : (
        <ul className="grid grid-cols-2 gap-3 max-[239px]:grid-cols-1 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {products.map((p) => (
            <li key={p.id}>
              <ProductCard product={p} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

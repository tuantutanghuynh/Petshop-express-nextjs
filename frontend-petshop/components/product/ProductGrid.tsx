// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Lưới hiển thị danh sách sản phẩm tự điều chỉnh số cột theo màn hình.

import type { Product } from '../../lib/types';
import { ProductCard } from './ProductCard';

// Mỗi trang có 24 sản phẩm (CATEGORY_PAGE_SIZE) nên chia 2, 3, 4 và 6 cột đều kín hàng cuối.
export function ProductGrid({ products }: { products: Product[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 max-[239px]:grid-cols-1 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {products.map((p) => (
        <li key={p.id}>
          <ProductCard product={p} />
        </li>
      ))}
    </ul>
  );
}

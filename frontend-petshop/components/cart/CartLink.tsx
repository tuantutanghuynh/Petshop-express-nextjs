'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Component nút liên kết tới giỏ hàng trên thanh header kèm số lượng sản phẩm.

import Link from 'next/link';
import { cartCount } from '../../lib/cart';
import { useCart } from './CartProvider';

// Biểu tượng giỏ hàng ở header hiển thị tổng số sản phẩm.
// Đưa số lượng vào aria-label để trình đọc màn hình đọc rõ "Giỏ hàng, 3 sản phẩm" thay vì chỉ đọc số.
export function CartLink() {
  const { cart } = useCart();
  const count = cartCount(cart);

  return (
    <Link
      href="/gio-hang"
      aria-label={`Giỏ hàng, ${count} sản phẩm`}
      className="flex min-h-11 min-w-11 flex-col items-center justify-center rounded-card px-2 text-ink hover:bg-mint"
    >
      <span aria-hidden="true" className="relative text-xl leading-none">
        🛒
        {count > 0 && (
          <span className="absolute -top-2 -right-3 grid min-w-5 place-items-center rounded-full bg-orange-ink px-1 text-xs font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </span>
      {/* Nhãn chữ dưới biểu tượng chỉ hiện từ 768px trở lên; trên điện thoại chỉ hiện biểu tượng. */}
      <span aria-hidden="true" className="hidden text-xs font-bold md:block">
        Giỏ hàng
      </span>
    </Link>
  );
}

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Trang giỏ hàng (/gio-hang): khung trang cho giỏ hàng cá nhân của khách hàng.
import type { Metadata } from 'next';
import { CartView } from '../../components/cart/CartView';

// Trang riêng theo từng khách hàng: không lập chỉ mục (và đã chặn trong robots.txt).
// Giỏ hàng được tải ở trình duyệt qua BFF vì cookie phiên đăng nhập là httpOnly.
export const metadata: Metadata = {
  title: 'Giỏ hàng',
  robots: { index: false, follow: false },
};

// Component trang giỏ hàng, nhúng CartView để hiển thị và thao tác sản phẩm.
export default function CartPage() {
  return (
    <main
      id="main"
      className="mx-auto min-h-dvh max-w-page px-4 py-6 max-md:pb-24 md:px-6"
    >
      <h1 className="mb-6 text-2xl font-extrabold">Giỏ hàng</h1>
      <CartView />
    </main>
  );
}

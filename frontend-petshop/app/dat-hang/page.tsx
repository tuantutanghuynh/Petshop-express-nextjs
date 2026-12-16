// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang đặt hàng (/dat-hang): tải thông tin chuyển khoản trên server và hiển thị quy trình đặt hàng.
import type { Metadata } from 'next';
import { CheckoutView } from '../../components/checkout/CheckoutView';
import { getBankInfo } from '../../services/content';

// Trang riêng tư (không lập chỉ mục và đã chặn trong robots.txt).
// Tài khoản ngân hàng là thông tin công khai của shop nên đọc trên server;
// còn giỏ hàng và đơn hàng sẽ đi qua BFF ở trình duyệt.
export const metadata: Metadata = {
  title: 'Đặt hàng',
  robots: { index: false, follow: false },
};

// Component trang đặt hàng, lấy trước thông tin ngân hàng và truyền xuống CheckoutView.
export default async function CheckoutPage() {
  const bank = await getBankInfo();

  return (
    <main
      id="main"
      className="mx-auto min-h-dvh max-w-page px-4 py-6 max-md:pb-24 md:px-6"
    >
      <h1 className="mb-6 text-2xl font-extrabold">Đặt hàng</h1>
      <CheckoutView bank={bank} />
    </main>
  );
}

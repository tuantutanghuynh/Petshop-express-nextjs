// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang xem chi tiết đơn hàng theo mã đơn của khách hàng.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderDetailView } from '../../../../components/orders/OrderDetailView';
import { isOrderCode } from '../../../../lib/orders';
import { getBankInfo } from '../../../../services/content';

// Trang thông tin đơn hàng cá nhân: không cho công cụ tìm kiếm lập chỉ mục hay theo dõi.
export const metadata: Metadata = {
  title: 'Chi tiết đơn hàng',
  robots: { index: false, follow: false },
};

type Props = {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ moi?: string | string[] }>;
};

// Dữ liệu đơn hàng được tải phía trình duyệt (do cookie phiên là httpOnly);
// tham số ?moi=1 đánh dấu vừa chuyển hướng sau khi đặt hàng để trang hiển thị thông báo đặt thành công.
export default async function OrderPage({ params, searchParams }: Props) {
  const [{ code }, { moi }] = await Promise.all([params, searchParams]);

  // Kiểm tra định dạng mã đơn hàng trước khi render.
  if (!isOrderCode(code)) {
    notFound();
  }

  const bank = await getBankInfo();

  return (
    <main id="main" className="mx-auto min-h-dvh max-w-page px-4 md:px-6 py-6">
      <OrderDetailView code={code} bank={bank} isNew={moi === '1'} />
    </main>
  );
}

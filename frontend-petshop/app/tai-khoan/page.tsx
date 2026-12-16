// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang tài khoản cá nhân của khách hàng.
import type { Metadata } from 'next';
import { AccountView } from '../../components/account/AccountView';

// Trang riêng tư của người dùng: không cho công cụ tìm kiếm index hay follow.
export const metadata: Metadata = {
  title: 'Tài khoản',
  robots: { index: false, follow: false },
};

// Hiển thị giao diện quản lý thông tin tài khoản và lịch sử đơn hàng.
export default function AccountPage() {
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-3xl px-4 md:px-6 py-6">
      <h1 className="mb-6 text-2xl font-extrabold">Tài khoản</h1>
      <AccountView />
    </main>
  );
}

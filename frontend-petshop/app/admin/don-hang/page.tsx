// Trang quản lý đơn hàng trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OrdersManager } from '../../../components/admin/orders/OrdersManager';

export const metadata: Metadata = {
  title: 'Đơn hàng',
};

// Trang danh sách đơn hàng; bọc Suspense vì useSearchParams cần ranh giới Suspense
// cho static shell (Next 16).
export default function AdminOrdersPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải đơn hàng"
          className="h-60 animate-pulse rounded-card bg-surface"
        />
      }
    >
      <OrdersManager />
    </Suspense>
  );
}

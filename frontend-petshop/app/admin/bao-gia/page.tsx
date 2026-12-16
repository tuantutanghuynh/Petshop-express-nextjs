// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Trang quản lý danh sách yêu cầu báo giá của khách hàng trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { QuotesManager } from '../../../components/admin/quotes/QuotesManager';

export const metadata: Metadata = { title: 'Yêu cầu báo giá' };

// Component con dùng useSearchParams nên cần bọc trong Suspense để giữ static shell (Next 16).
export default function AdminQuotesPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải yêu cầu báo giá"
          className="h-60 animate-pulse rounded-card bg-surface"
        />
      }
    >
      <QuotesManager />
    </Suspense>
  );
}

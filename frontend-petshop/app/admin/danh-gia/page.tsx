// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang quản lý và kiểm duyệt đánh giá sản phẩm trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReviewsManager } from '../../../components/admin/reviews/ReviewsManager';

export const metadata: Metadata = { title: 'Đánh giá sản phẩm' };

// Component con dùng useSearchParams (tab, stars, page) nên cần bọc trong Suspense để giữ static shell (Next 16).
export default function AdminReviewsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải đánh giá"
          className="h-60 animate-pulse rounded-card bg-line"
        />
      }
    >
      <ReviewsManager />
    </Suspense>
  );
}

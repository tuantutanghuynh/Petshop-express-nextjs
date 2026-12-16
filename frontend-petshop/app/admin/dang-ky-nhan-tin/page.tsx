// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Trang quản lý danh sách người dùng đăng ký nhận bản tin trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SubscribersManager } from '../../../components/admin/newsletter/SubscribersManager';

export const metadata: Metadata = { title: 'Đăng ký nhận tin' };

// Component con dùng useSearchParams nên cần bọc trong Suspense để giữ static shell (Next 16).
export default function AdminNewsletterPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải danh sách"
          className="h-60 animate-pulse rounded-card bg-surface"
        />
      }
    >
      <SubscribersManager />
    </Suspense>
  );
}

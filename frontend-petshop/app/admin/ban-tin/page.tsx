// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Trang danh sách quản lý các chiến dịch bản tin trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CampaignsManager } from '../../../components/admin/newsletter/CampaignsManager';

export const metadata: Metadata = { title: 'Bản tin' };

// Component con dùng useSearchParams (tab, page) nên cần bọc trong Suspense để giữ static shell (Next 16).
export default function AdminCampaignsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải bản tin"
          className="h-60 animate-pulse rounded-card bg-line"
        />
      }
    >
      <CampaignsManager />
    </Suspense>
  );
}

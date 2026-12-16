// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Trang quản lý thư viện ảnh trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GalleryManager } from '../../../components/admin/gallery/GalleryManager';

export const metadata: Metadata = {
  title: 'Thư viện ảnh',
};

// Trang danh sách thư viện ảnh; bọc Suspense vì useSearchParams (số trang) cần ranh giới
// Suspense cho static shell (Next 16).
export default function AdminGalleryPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải ảnh"
          className="h-60 animate-pulse rounded-card bg-line"
        />
      }
    >
      <GalleryManager />
    </Suspense>
  );
}

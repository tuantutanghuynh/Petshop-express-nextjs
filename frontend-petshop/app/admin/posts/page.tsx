// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Trang quản lý danh sách bài viết trong khu vực quản trị.

import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PostsManager } from '../../../components/admin/posts/PostsManager';

export const metadata: Metadata = {
  title: 'Bài viết',
};

// PostsManager dùng useSearchParams (tab, tìm kiếm, phân trang) nên cần bọc trong Suspense
// để tương thích với static shell của Next 16.
export default function AdminPostsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải bài viết"
          className="h-60 animate-pulse rounded-card bg-line"
        />
      }
    >
      <PostsManager />
    </Suspense>
  );
}

// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Trang chỉnh sửa bài viết theo mã định danh trong khu vực quản trị.

import type { Metadata } from 'next';
import Link from 'next/link';
import { PostForm } from '../../../../components/admin/posts/PostForm';

export const metadata: Metadata = {
  title: 'Sửa bài viết',
};

type Props = {
  params: Promise<{
    id: string;
  }>;
};

// Lấy `id` bài viết từ tham số route động và hiển thị biểu mẫu chỉnh sửa.
export default async function AdminEditPostPage({ params }: Props) {
  const { id } = await params;

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link
          href="/admin/posts"
          className="inline-flex min-h-11 items-center underline"
        >Bài viết</Link> › <span>Sửa bài</span>
      </nav>
      <h1 className="text-2xl leading-[1.3] font-extrabold">Sửa bài viết</h1>
      <PostForm id={id} />
    </div>
  );
}

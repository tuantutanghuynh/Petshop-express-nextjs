// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Trang chỉnh sửa ảnh trong thư viện ảnh của khu vực quản trị.
import type { Metadata } from 'next';
import Link from 'next/link';
import { GalleryForm } from '../../../../components/admin/gallery/GalleryForm';

export const metadata: Metadata = {
  title: 'Sửa ảnh',
};

type Props = {
  params: Promise<{ id: string }>;
};

// Render trang sửa ảnh dựa trên id lấy từ route params.
export default async function AdminEditGalleryItemPage({ params }: Props) {
  const { id } = await params;

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link
          href="/admin/gallery"
          className="inline-flex min-h-11 items-center underline"
        >
          Thư viện ảnh
        </Link> › <span>Sửa ảnh</span>
      </nav>
      <h1 className="text-2xl leading-[1.3] font-extrabold">Sửa ảnh</h1>
      <GalleryForm id={id} />
    </div>
  );
}

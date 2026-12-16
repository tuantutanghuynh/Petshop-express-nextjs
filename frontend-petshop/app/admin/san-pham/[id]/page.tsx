// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Trang chỉnh sửa sản phẩm theo mã định danh trong khu vực quản trị.

import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ProductEditor } from '../../../../components/admin/products/ProductEditor';

export const metadata: Metadata = {
  title: 'Sửa sản phẩm',
};

type Props = {
  params: Promise<{
    id: string;
  }>;
};

// Lấy `id` sản phẩm từ tham số route động và hiển thị giao diện chỉnh sửa sản phẩm.
export default async function AdminEditProductPage({ params }: Props) {
  const { id } = await params;

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link
          href="/admin/san-pham"
          className="inline-flex min-h-11 items-center underline"
        >Sản phẩm</Link> › <span>Sửa</span>
      </nav>
      <h1 className="text-2xl leading-[1.3] font-extrabold">Sửa sản phẩm</h1>
      {/* ProductEditor dùng useSearchParams (hiển thị thông báo vừa tạo) nên cần bọc Suspense (Next 16). */}
      <Suspense
        fallback={
          <div
            aria-busy="true"
            className="h-64 animate-pulse rounded-card bg-surface"
          />
        }
      >
        <ProductEditor id={id} />
      </Suspense>
    </div>
  );
}

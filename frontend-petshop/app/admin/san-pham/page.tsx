// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Trang quản trị danh sách sản phẩm (/admin/san-pham).
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProductsManager } from '../../../components/admin/products/ProductsManager';

// Tiêu đề hiển thị trên tab trình duyệt cho trang quản lý sản phẩm.
export const metadata: Metadata = {
  title: 'Sản phẩm',
};

// Bọc ProductsManager trong Suspense vì bên trong có dùng useSearchParams (yêu cầu của Next 16).
export default function AdminProductsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          className="h-48 animate-pulse rounded-card bg-surface"
        />
      }
    >
      <ProductsManager />
    </Suspense>
  );
}

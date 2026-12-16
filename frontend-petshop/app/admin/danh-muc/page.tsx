// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 1/2] Xem: docs/REBUILD_INDEX.md
// Trang quản lý danh mục sản phẩm và các thông số kỹ thuật đi kèm trong khu vực quản trị.
import type { Metadata } from 'next';
import { CategoryManager } from '../../../components/admin/categories/CategoryManager';

export const metadata: Metadata = { title: 'Danh mục' };

// Hiển thị tiêu đề và màn hình quản lý danh mục cùng bộ thông số sản phẩm.
export default function AdminCategoriesPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl leading-[1.3] font-extrabold">
        Danh mục &amp; thông số
      </h1>
      <CategoryManager />
    </>
  );
}

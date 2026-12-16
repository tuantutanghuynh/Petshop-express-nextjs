// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 4/4] Xem: docs/REBUILD_INDEX.md
// Trang cấu hình nội dung trang chủ và thông tin cửa hàng trong khu vực quản trị.
import type { Metadata } from 'next';
import { SettingsEditor } from '../../../components/admin/settings/SettingsEditor';

export const metadata: Metadata = { title: 'Cấu hình trang chủ' };

// Hiển thị tiêu đề và trình chỉnh sửa cấu hình trang chủ cùng thông tin shop.
export default function AdminSettingsPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl font-extrabold">
        Cấu hình trang chủ &amp; thông tin shop
      </h1>
      <SettingsEditor />
    </>
  );
}

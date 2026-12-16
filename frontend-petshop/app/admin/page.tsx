// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Trang chủ khu vực quản trị, hiển thị màn hình tổng quan hệ thống.

import type { Metadata } from 'next';
import { Dashboard } from '../../components/admin/dashboard/Dashboard';

export const metadata: Metadata = {
  title: 'Tổng quan',
};

// Render bảng điều khiển tổng quan cho quản trị viên.
export default function AdminHomePage() {
  return <Dashboard />;
}

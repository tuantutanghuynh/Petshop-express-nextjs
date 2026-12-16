// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Layout chung cho toàn bộ các trang trong khu vực quản trị (/admin).
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AdminShell } from '../../components/admin/shell/AdminShell';

// robots.txt chỉ chặn bot thu thập dữ liệu; URL bị chặn vẫn có thể bị lập chỉ mục nếu
// được gắn liên kết từ trang khác, nên cần chặn rõ bằng meta robots.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

// Bọc các trang con trong khung giao diện quản trị AdminShell.
export default function Layout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}

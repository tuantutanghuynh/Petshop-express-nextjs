// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Layout khung chung cho các trang thuộc khu vực blog kiến thức.
import type { ReactNode } from 'react';

// Dùng cùng khung độ rộng trang (max-w-page) như các trang cửa hàng (trước đây dùng cột hẹp max-w-3xl).
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="mx-auto max-w-page px-4 pb-8 md:px-6">
      {children}
    </main>
  );
}

// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Layout bao ngoài cho khu vực thư viện ảnh (/gallery), giữ khung trang đồng nhất với các trang cửa hàng.
import type { ReactNode } from 'react';

// Dùng cùng khung max-w-page như các trang shop (trước đây từng là cột hẹp max-w-3xl).
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="mx-auto max-w-page px-4 pb-8 md:px-6">
      {children}
    </main>
  );
}

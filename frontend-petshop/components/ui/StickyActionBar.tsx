// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Thanh hành động cố định ở đáy màn hình dành riêng cho thiết bị di động.

import type { ReactNode } from 'react';

// Thanh thao tác chính chỉ hiện trên điện thoại, đặt trong tầm ngón cái ngay phía trên bottom tab bar
// (56px + vùng home-indicator của iPhone). Trang dùng component này cần chừa khoảng đệm `max-md:pb-24`
// để thanh không che mất các dòng nội dung cuối trang.
export function StickyActionBar({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-40 border-t border-line bg-surface/95 px-4 py-2 backdrop-blur md:hidden"
    >
      <div className="mx-auto flex max-w-page items-center justify-between gap-3">
        {children}
      </div>
    </div>
  );
}

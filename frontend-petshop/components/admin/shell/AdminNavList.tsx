'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Danh sách điều hướng khu vực quản trị, dùng chung cho sidebar desktop và drawer trên di động.

import Link from 'next/link';
import { ADMIN_NAV, activeNavItem } from '../../../lib/adminNav';

// Hiển thị menu quản trị: mục chưa hoàn thiện chỉ hiện chữ thường kèm nhãn "Sắp có" (không trỏ ra 404).
// `badges` là số mục đang chờ xử lý theo từng đường dẫn (ví dụ đánh giá chờ duyệt), chỉ hiện khi > 0.
export function AdminNavList({
  pathname,
  badges = {},
}: {
  pathname: string;
  badges?: Record<string, number>;
}) {
  const current = activeNavItem(pathname);

  return (
    <ul className="flex flex-col gap-1">
      {ADMIN_NAV.map((item) => {
        const row = 'flex min-h-11 items-center gap-3 rounded-[var(--radius-sm)] px-3 text-sm';

        // Mục chưa sẵn sàng được vô hiệu hoá để tránh người dùng bấm nhầm sang trang 404.
        if (!item.ready) {
          return (
            <li key={item.href}>
              <span aria-disabled="true" className={`${row} text-white/40`}>
                <span aria-hidden="true" className="w-6 shrink-0 text-center text-base">
                  {item.icon}
                </span>
                {item.label}
                <span className="ml-auto text-xs">Sắp có</span>
              </span>
            </li>
          );
        }

        const active = current?.href === item.href;

        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`${row} ${active ? 'bg-white/10 font-bold text-white' : 'text-white/80 hover:bg-white/5 hover:text-white'}`}
            >
              <span aria-hidden="true" className="w-6 shrink-0 text-center text-base">
                {item.icon}
              </span>
              {item.label}
              {(badges[item.href] ?? 0) > 0 && (
                <span className="ml-auto rounded-full bg-yellow px-2 text-xs leading-[1.6] font-bold text-ink tabular-nums">
                  {badges[item.href]}
                  <span className="sr-only"> đang chờ</span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

'use client';

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Menu xổ rộng (mega menu) cho các nhóm danh mục lớn như Chó, Mèo trên thanh điều hướng.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { categoryPath } from '../../lib/seo/structuredData';
import { Chevron } from '../ui/Chevron';

type Item = {
  slug: string;
  name: string;
  panel: ReactNode;
};

const HOVER_DELAY_MS = 150;

// Mục dạng "Chó ▾" / "Mèo ▾": tên dẫn thẳng sang trang loài, nút ▾ hoặc di chuột sẽ mở panel con.
// Panel luôn được render sẵn trong HTML (chỉ ẩn bằng hidden) để crawler đọc được toàn bộ danh mục.
// Nhấn Escape sẽ đóng và trả focus về nút ▾; click ra ngoài hoặc chuyển trang sẽ tự đóng.
// Panel định vị theo <header> sticky nên trải rộng toàn header, tách khỏi vùng cuộn của MainNav.
export function MegaMenu({ items }: { items: Item[] }) {
  // Lưu kèm pathname lúc mở menu: khi đổi trang, path không còn khớp nên menu tự coi là đã đóng
  // mà không cần gọi setState trong useEffect.
  const [opened, setOpened] = useState<{ slug: string; on: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const open = opened && opened.on === pathname ? opened.slug : null;
  const setOpen = (slug: string | null) => setOpened(slug ? { slug, on: pathname } : null);

  // Trì hoãn đóng/mở khi di chuột để tránh menu bị nháy khi người dùng lướt ngang qua.
  const openLater = (slug: string | null) => {
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setOpen(slug), HOVER_DELAY_MS);
  };

  // Dọn timer khi component bị huỷ để tránh cập nhật state sau khi unmount.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  // Lắng nghe phím Escape và click ngoài vùng menu khi có panel đang mở.
  useEffect(() => {
    if (!open) {
      return;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') {
        return;
      }
      root.current?.querySelector<HTMLButtonElement>(`[data-toggle="${open}"]`)?.focus();
      setOpened(null);
    };

    const onClick = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpened(null);
      }
    };

    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);

    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className="flex shrink-0 items-center"
      onMouseLeave={() => openLater(null)}
    >
      {items.map((item) => {
        const isOpen = open === item.slug;

        return (
          <div
            key={item.slug}
            className={`flex min-h-11 items-center gap-0.5 rounded-full pr-1 pl-3 hover:bg-mint ${isOpen ? 'bg-mint' : ''}`}
            onMouseEnter={() => openLater(item.slug)}
          >
            <Link
              href={categoryPath(item.slug)}
              className="flex min-h-11 items-center text-sm font-bold whitespace-nowrap text-ink"
            >
              {item.name}
            </Link>
            {/* Vùng bấm 32×44 nằm chung trong pill cao 44px giúp nút mũi tên dễ thao tác hơn. */}
            <button
              type="button"
              data-toggle={item.slug}
              aria-expanded={isOpen}
              aria-controls={`mega-${item.slug}`}
              aria-label={`Mở danh mục ${item.name}`}
              onClick={() => setOpen(isOpen ? null : item.slug)}
              className="grid h-11 w-8 place-items-center rounded-full text-ink focus-visible:outline-offset-[-3px]"
            >
              <Chevron className={isOpen ? 'rotate-180' : ''} />
            </button>
            <div
              id={`mega-${item.slug}`}
              hidden={!isOpen}
              className="absolute inset-x-0 top-full z-50 max-h-[calc(100dvh-140px)] overflow-y-auto overscroll-contain border-t border-line bg-surface shadow-card"
            >
              {item.panel}
            </div>
          </div>
        );
      })}
    </div>
  );
}

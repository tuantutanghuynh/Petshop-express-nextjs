'use client';

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Khung bọc cuộn ngang cho dải danh mục, bổ sung hai nút điều hướng trái/phải trên màn hình từ 768px trở lên.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

// Dải cuộn ngang có nút ‹ › từ màn hình 768px (điện thoại vuốt trực tiếp).
// Danh sách bên trong được render từ server, component này chỉ cuộn và vô hiệu hóa nút khi chạm mép đầu/cuối.
export function CategoryScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  // Đo vị trí cuộn hiện tại để bật/tắt trạng thái disable của nút trái và nút phải.
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    setEdges({
      start: el.scrollLeft <= 1,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
    });
  }, []);

  // Theo dõi thay đổi kích thước khung chứa và sự kiện cuộn để cập nhật lại hai đầu mép.
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [measure]);

  // Cuộn mượt 80% chiều rộng khung nhìn theo hướng được chọn.
  const scroll = (dir: 1 | -1) =>
    ref.current?.scrollBy({
      left: dir * ref.current.clientWidth * 0.8,
      behavior: 'smooth',
    });

  const button =
    'hidden size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-xl text-ink disabled:opacity-40 md:grid';

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        aria-label="Danh mục trước"
        className={button}
        disabled={edges.start}
        onClick={() => scroll(-1)}
      >‹</button>
      <div ref={ref} className="min-w-0 flex-1 overflow-x-auto">
        {children}
      </div>
      <button
        type="button"
        aria-label="Danh mục sau"
        className={button}
        disabled={edges.end}
        onClick={() => scroll(1)}
      >›</button>
    </div>
  );
}

'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Thanh tab lọc trạng thái dùng chung cho các danh sách quản trị (báo giá, liên hệ...).

type Tab = {
  key: string;
  label: string;
};

// Hiển thị hàng tab trạng thái cuộn ngang trên mobile; mỗi tab cao tối thiểu 44px và tô nổi tab đang chọn.
export function AdminTabs({
  tabs,
  current,
  onSelect,
  label,
}: {
  tabs: Tab[];
  current: string;
  onSelect: (key: string) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0"
    >
      {tabs.map((t) => {
        const on = t.key === current;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(t.key)}
            className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-bold whitespace-nowrap ${on ? 'bg-brand-ink text-white' : 'border border-line bg-surface text-ink'}`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

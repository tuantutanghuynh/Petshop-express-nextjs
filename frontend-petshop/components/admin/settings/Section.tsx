// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 4/4] Xem: docs/REBUILD_INDEX.md
// Khối hiển thị một nhóm cài đặt dùng chung trong trang cấu hình quản trị.

import type { ReactNode } from 'react';

// Khung nhóm cài đặt gồm tiêu đề, mô tả gợi ý tùy chọn và nội dung bên trong.
export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-panel bg-surface p-4 shadow-card md:p-6">
      <div>
        <h2 className="text-lg font-extrabold">{title}</h2>
        {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

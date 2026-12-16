// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component ô nhập văn bản chuẩn kèm nhãn (label), ghi chú gợi ý (hint) và thông báo lỗi.

import type { InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'name'> & {
  name: string;
  label: string;
  error?: string;
  hint?: string;
};

// Nhãn đặt phía trên ô nhập, lỗi đặt bên dưới và liên kết qua aria-describedby cho trình đọc màn hình.
// Dùng text-base (16px) để ngăn iOS Safari tự động phóng to trang khi người dùng focus vào ô nhập.
export function TextField({
  name,
  label,
  error,
  hint,
  className = '',
  ...input
}: Props) {
  const id = `f-${name}`;

  // Gom các ID mô tả (lỗi, gợi ý) để gắn vào aria-describedby của thẻ input.
  const describedBy =
    [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-sm font-bold text-ink">
        {label}
      </label>
      <input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`min-h-12 w-full min-w-0 rounded-[var(--radius-sm)] border bg-surface px-3 text-base text-ink read-only:bg-surface-alt read-only:text-muted ${error ? 'border-pink-ink' : 'border-line'}`}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-pink-ink">
          {error}
        </p>
      )}
    </div>
  );
}

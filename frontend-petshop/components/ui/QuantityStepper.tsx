'use client';

// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component bộ điều khiển tăng/giảm số lượng (QuantityStepper) dùng trên giao diện client.

type Props = {
  value: number;
  min?: number;
  max: number;
  disabled?: boolean;
  label: string;
  onChange: (value: number) => void;
};

// Hiển thị bộ nút − n + kích thước 44px; giá trị dùng thẻ <output> thay vì input tự do để tránh
// người dùng nhập chuỗi không hợp lệ ("abc", 1e9) và đảm bảo mọi giá trị đều được backend chấp nhận.
export function QuantityStepper({
  value,
  min = 1,
  max,
  disabled,
  label,
  onChange,
}: Props) {
  const button =
    'grid size-11 place-items-center text-xl font-bold text-ink disabled:text-muted disabled:opacity-50';

  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center rounded-full border border-line"
    >
      <button
        type="button"
        className={button}
        aria-label="Giảm số lượng"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <output aria-live="polite" className="min-w-8 text-center font-bold text-ink">
        {value}
      </output>
      <button
        type="button"
        className={button}
        aria-label="Tăng số lượng"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

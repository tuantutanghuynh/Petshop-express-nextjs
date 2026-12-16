// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Hiển thị dãy 5 sao đánh giá chỉ đọc với phần tô màu theo tỷ lệ phần trăm.

import { formatRating } from '../../lib/reviews';

// Dãy sao chỉ đọc: phần tô vàng được cắt theo tỷ lệ điểm (ví dụ 4,7 tô 94%).
// Trình đọc màn hình sẽ đọc con số điểm thay vì đọc rời 5 ký tự ngôi sao.
export function Stars({ value, className = 'text-base' }: { value: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, (value / 5) * 100));

  return (
    <span
      role="img"
      aria-label={`${formatRating(value)} trên 5 sao`}
      className={`relative inline-block leading-none tracking-[0.1em] whitespace-nowrap ${className}`}
    >
      <span aria-hidden="true" className="text-line">
        ★★★★★
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-0 overflow-hidden text-yellow"
        style={{ width: `${percent}%` }}
      >
        ★★★★★
      </span>
    </span>
  );
}

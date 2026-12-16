// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Nhãn hiển thị trạng thái đơn hàng và bảng ánh xạ màu sắc dùng chung.

import { orderStatusLabel, type StatusTone } from '../../lib/orders';

// Ánh xạ nhóm màu trạng thái sang lớp Tailwind, dùng chung với danh sách và ngăn kéo đơn hàng admin.
export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  wait: 'bg-yellow-bg text-yellow-ink',
  ok: 'bg-mint text-brand-deep',
  done: 'bg-mint-card text-brand-deep',
  off: 'bg-surface-alt text-muted',
};

// Hiển thị huy hiệu trạng thái hiện tại dựa trên trạng thái đơn hàng và trạng thái thanh toán.
export function OrderStatusBadge({
  order,
}: {
  order: { orderStatus: string; paymentStatus: string };
}) {
  const { label, tone } = orderStatusLabel(order);

  return (
    <span
      className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${STATUS_TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}

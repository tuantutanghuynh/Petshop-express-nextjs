// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích tính khoảng thời gian và định dạng mốc thời gian cho trang tổng quan admin.
// Thời gian so sánh theo UTC; mốc "tháng này" tính từ 00:00 ngày mùng 1 theo giờ Việt Nam (UTC+7, không có DST).

const VN_OFFSET_MS = 7 * 3_600_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Period = '30d' | 'month';

// Tính khoảng thời gian ISO (from/to) theo kỳ báo cáo: 30 ngày gần nhất hoặc từ đầu tháng theo giờ Việt Nam.
export function rangeFor(period: Period, now: Date): { from: string; to: string } {
  if (period === '30d') {
    return {
      from: new Date(now.getTime() - 30 * DAY).toISOString(),
      to: now.toISOString(),
    };
  }

  // Dịch sang giờ Việt Nam để lấy đúng ngày mùng 1 của tháng hiện tại, sau đó đổi ngược về UTC.
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const monthStart = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - VN_OFFSET_MS;
  return {
    from: new Date(monthStart).toISOString(),
    to: now.toISOString(),
  };
}

// Lọc các đơn chuyển khoản đang giữ tồn kho, sắp xếp theo thời điểm hết hạn sớm nhất và giới hạn số lượng hiển thị.
export function expiringOrders<T extends { expiresAt: string | null }>(
  orders: T[],
  limit = 5,
): T[] {
  return orders
    .filter((o): o is T & { expiresAt: string } => o.expiresAt !== null)
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))
    .slice(0, limit);
}

// Tính chuỗi hiển thị thời gian còn lại trước khi hết hạn giữ hàng (hoặc đã quá hạn).
export function timeLeft(expiresAt: string, now: Date): string {
  const ms = Date.parse(expiresAt) - now.getTime();
  if (ms <= 0) {
    return 'đã quá hạn';
  }
  return ms < HOUR
    ? `còn ${Math.ceil(ms / MINUTE)} phút`
    : `còn ${Math.floor(ms / HOUR)} giờ`;
}

// Định dạng mốc thời gian tạo thành chuỗi tương đối ("vừa xong", "X phút trước", ...).
export function timeAgo(createdAt: string, now: Date): string {
  const ms = now.getTime() - Date.parse(createdAt);
  if (ms < MINUTE) {
    return 'vừa xong';
  }
  if (ms < HOUR) {
    return `${Math.floor(ms / MINUTE)} phút trước`;
  }
  if (ms < DAY) {
    return `${Math.floor(ms / HOUR)} giờ trước`;
  }
  return `${Math.floor(ms / DAY)} ngày trước`;
}

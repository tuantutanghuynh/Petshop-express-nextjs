// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các hàm tính toán trên trang Tổng quan admin (`lib/adminDashboard.ts`).
 *
 * Mục đích:
 * - Đảm bảo khoảng thời gian thống kê doanh thu/báo giá được tính chính xác theo múi giờ
 *   Việt Nam (UTC+7, spec 2026-10-21 admin shell).
 * - Đảm bảo danh sách đơn chuyển khoản sắp hết hạn giữ hàng được lọc và sắp xếp ưu tiên
 *   đơn gần hết hạn nhất lên đầu.
 * - Đảm bảo các chuỗi thời gian tương đối bằng tiếng Việt (`còn ...`, `... trước`) hiển thị chính xác.
 */

import { describe, expect, it } from 'vitest';
import { expiringOrders, rangeFor, timeAgo, timeLeft } from '../lib/adminDashboard';

// Mốc thời gian cố định dùng chung cho test: 05:00 UTC tương ứng 12:00 trưa giờ Việt Nam.
const now = new Date('2026-10-21T05:00:00.000Z');

// Nhóm kiểm thử tính khoảng thời gian lọc (`from`, `to`) cho biểu đồ và số liệu tổng quan.
describe('rangeFor', () => {
  // Đầu vào: chế độ `'30d'` và mốc thời gian `now`.
  // Hành động: gọi `rangeFor('30d', now)`.
  // Mong đợi: trả về khoảng thời gian kéo dài đúng 30 ngày gần nhất tính đến `now`.
  it('covers the last 30 days up to now', () => {
    expect(rangeFor('30d', now)).toEqual({
      from: '2026-09-21T05:00:00.000Z',
      to: '2026-10-21T05:00:00.000Z',
    });
  });

  // Đầu vào: chế độ `'month'` tại ngày bình thường và thời điểm 18:00 UTC ngày 31/10 (tức 01:00 sáng 1/11 giờ VN).
  // Hành động: gọi `rangeFor('month', ...)`.
  // Mong đợi: mốc bắt đầu tháng luôn là 00:00 ngày mùng 1 theo giờ Việt Nam (tức 17:00 UTC ngày cuối tháng trước).
  it('starts "this month" at 00:00 on the 1st in Vietnam', () => {
    expect(rangeFor('month', now).from).toBe('2026-09-30T17:00:00.000Z');
    // 18:00 UTC ngày 31/10 đã bước sang 01:00 ngày 01/11 tại Việt Nam -> đầu tháng phải là 00:00 01/11 giờ VN.
    expect(rangeFor('month', new Date('2026-10-31T18:00:00.000Z')).from).toBe(
      '2026-10-31T17:00:00.000Z',
    );
  });
});

// Nhóm kiểm thử lọc và sắp xếp các đơn hàng sắp hết thời gian giữ kho.
describe('expiringOrders', () => {
  // Đầu vào: danh sách 4 đơn hàng (có đơn `expiresAt` là `null` và các mốc thời gian chưa sắp xếp), giới hạn lấy 2 đơn.
  // Hành động: gọi `expiringOrders(list, 2)`.
  // Mong đợi: bỏ qua đơn không có hạn giữ hàng (`X`), sắp tăng dần theo thời điểm hết hạn và chỉ lấy tối đa 2 đơn (`A`, `B`).
  it('sorts by hold expiry, skips orders without one, and caps the list', () => {
    const o = (code: string, expiresAt: string | null) => ({ code, expiresAt });
    const list = [
      o('C', '2026-10-21T09:00:00Z'),
      o('A', '2026-10-21T06:00:00Z'),
      o('X', null),
      o('B', '2026-10-21T07:00:00Z'),
    ];

    expect(expiringOrders(list, 2).map((x) => x.code)).toEqual(['A', 'B']);
  });
});

// Nhóm kiểm thử định dạng thời gian còn lại (`timeLeft`) và thời gian đã trôi qua (`timeAgo`).
describe('timeLeft / timeAgo', () => {
  // Đầu vào: các mốc hết hạn còn 2.5 giờ, còn 15 phút và đã trôi qua 1 phút so với `now`.
  // Hành động: gọi `timeLeft(expiresAt, now)`.
  // Mong đợi: hiển thị ngắn gọn theo giờ, phút hoặc `'đã quá hạn'` khi đã vượt mốc.
  it('says how long a hold still runs', () => {
    expect(timeLeft('2026-10-21T07:30:00.000Z', now)).toBe('còn 2 giờ');
    expect(timeLeft('2026-10-21T05:15:00.000Z', now)).toBe('còn 15 phút');
    expect(timeLeft('2026-10-21T04:59:00.000Z', now)).toBe('đã quá hạn');
  });

  // Đầu vào: các mốc quá khứ cách `now` lần lượt 30 giây, 10 phút, 1 giờ và 3 ngày.
  // Hành động: gọi `timeAgo(createdAt, now)`.
  // Mong đợi: trả về chuỗi tiếng Việt tương ứng (`vừa xong`, `10 phút trước`, `1 giờ trước`, `3 ngày trước`).
  it('says how long ago something arrived', () => {
    expect(timeAgo('2026-10-21T04:59:30.000Z', now)).toBe('vừa xong');
    expect(timeAgo('2026-10-21T04:50:00.000Z', now)).toBe('10 phút trước');
    expect(timeAgo('2026-10-21T04:00:00.000Z', now)).toBe('1 giờ trước');
    expect(timeAgo('2026-10-18T05:00:00.000Z', now)).toBe('3 ngày trước');
  });
});

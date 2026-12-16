// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  formatVietnamDateTime,
  fromVietnamLocal,
  toVietnamLocal,
} from '../lib/vnTime';

// Bộ test kiểm tra các hàm chuyển đổi và định dạng thời gian theo múi giờ Việt Nam (UTC+7).
// Admin luôn nhập thời gian theo giờ Việt Nam dù máy tính đang đặt múi giờ nào, trong khi
// API lưu trữ theo chuẩn UTC; bộ test này đảm bảo việc chuyển đổi hai chiều luôn chính xác
// (kể cả lúc qua nửa đêm lệch ngày) và từ chối các chuỗi ngày giờ không hợp lệ.

// Nhóm test các thao tác chuyển đổi UTC <-> giờ Việt Nam và định dạng hiển thị.
describe('Vietnam local time', () => {
  // Đầu vào: mốc thời gian chuẩn ISO UTC -> gọi toVietnamLocal
  // -> kỳ vọng đổi sang chuỗi YYYY-MM-DDTHH:mm cho ô input datetime-local theo giờ VN (+7 giờ),
  // bao gồm cả trường hợp cộng 7 tiếng làm nhảy sang ngày hôm sau.
  it('turns a UTC instant into the datetime-local text seen in Vietnam', () => {
    // 01:30 UTC tương ứng 08:30 cùng ngày tại Việt Nam.
    expect(toVietnamLocal('2026-11-10T01:30:00.000Z')).toBe('2026-11-10T08:30');

    // 20:00 UTC + 7 giờ nhảy sang 03:00 ngày hôm sau tại Việt Nam.
    expect(toVietnamLocal('2026-11-10T20:00:00.000Z')).toBe('2026-11-11T03:00');
  });

  // Đầu vào: chuỗi ngày giờ từ input datetime-local theo giờ Việt Nam -> gọi fromVietnamLocal
  // -> kỳ vọng chuyển về chuỗi ISO UTC (-7 giờ) để gửi lên API,
  // bao gồm cả trường hợp trừ 7 tiếng lùi về ngày hôm trước.
  it('reads a datetime-local text as Vietnam time', () => {
    // 08:30 giờ VN lùi 7 tiếng thành 01:30 UTC cùng ngày.
    expect(fromVietnamLocal('2026-11-10T08:30')).toBe('2026-11-10T01:30:00.000Z');

    // 03:00 giờ VN lùi 7 tiếng về 20:00 UTC ngày hôm trước.
    expect(fromVietnamLocal('2026-11-11T03:00')).toBe('2026-11-10T20:00:00.000Z');
  });

  // Đầu vào: các chuỗi thời gian sai định dạng hoặc không có thật (rỗng, ngày 30/02, thiếu 'T',
  // chuỗi chữ, giờ 25:00) -> gọi fromVietnamLocal -> kỳ vọng từ chối và trả về null.
  it.each(['', '2026-02-30T10:00', '2026-11-10 08:30', 'abc', '2026-11-10T25:00'])(
    'refuses %j',
    (v) => {
      expect(fromVietnamLocal(v)).toBeNull();
    },
  );

  // Đầu vào: chuỗi thời gian ISO UTC -> gọi formatVietnamDateTime
  // -> kỳ vọng định dạng thành chuỗi hiển thị 'HH:mm dd/MM/yyyy' theo giờ Việt Nam.
  it('formats an instant for display in Vietnam time', () => {
    expect(formatVietnamDateTime('2026-11-10T01:30:00.000Z')).toBe('08:30 10/11/2026');
  });
});

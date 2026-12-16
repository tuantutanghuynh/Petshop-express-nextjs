// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các hàm tiện ích của trang `/admin/lien-he` (`lib/adminContacts.ts`).
 *
 * Mục đích:
 * - Đảm bảo trạng thái tab và phân trang trên URL hoạt động đúng (mặc định ưu tiên tin nhắn
 *   chưa đọc theo spec 2026-10-22) và ánh xạ chính xác sang tham số gọi API backend.
 * - Đảm bảo liên kết `mailto:` phản hồi khách hàng luôn điền sẵn tiêu đề `"Re: ..."` và
 *   mã hoá URL an toàn với tiếng Việt.
 */

import { describe, expect, it } from 'vitest';
import {
  contactsApiPath,
  contactsHref,
  mailtoHref,
  parseContactsQuery,
} from '../lib/adminContacts';

// Nhóm kiểm thử đọc/tạo URL trạng thái và đường dẫn API cho danh sách liên hệ.
describe('contacts URL state', () => {
  // Đầu vào: query rỗng và các tổ hợp `{ tab, page }` khác nhau (`unread`, `read`, `all`).
  // Hành động: gọi `parseContactsQuery`, `contactsHref` và `contactsApiPath`.
  // Mong đợi: mặc định về tab `'unread'` trang 1, ẩn query thừa cho URL mặc định, và ánh xạ đúng `isRead` khi gọi API.
  it('defaults to unread and maps tabs to isRead', () => {
    // Không có query trên URL -> mặc định mở tab tin chưa đọc, trang 1.
    expect(parseContactsQuery(new URLSearchParams(''))).toEqual({
      tab: 'unread',
      page: 1,
    });

    // Trạng thái mặc định cho ra đường dẫn gọn, trạng thái khác gắn đủ query param.
    expect(contactsHref({ tab: 'unread', page: 1 })).toBe('/admin/lien-he');
    expect(contactsHref({ tab: 'read', page: 2 })).toBe(
      '/admin/lien-he?tab=read&page=2',
    );

    // Ánh xạ tab sang tham số `isRead` của API (tab `all` không gửi `isRead`).
    expect(contactsApiPath({ tab: 'unread', page: 1 })).toBe(
      '/contact/admin/list?page=1&pageSize=20&isRead=false',
    );
    expect(contactsApiPath({ tab: 'all', page: 1 })).toBe(
      '/contact/admin/list?page=1&pageSize=20',
    );
  });
});

// Nhóm kiểm thử hàm tạo đường dẫn `mailto:` để mở ứng dụng email trả lời khách.
describe('mailtoHref', () => {
  // Đầu vào: email khách hàng kèm tiêu đề tiếng Việt có dấu, và trường hợp tiêu đề là `null`.
  // Hành động: gọi `mailtoHref(email, subject)`.
  // Mong đợi: ghép tiền tố `"Re: "`, dùng tiêu đề mặc định khi bị `null`, và encode toàn bộ ký tự đặc biệt/tiếng Việt.
  it('replies with "Re:" and encodes everything', () => {
    expect(mailtoHref('ha@example.com', 'Hỏi về pate')).toBe(
      'mailto:ha@example.com?subject=Re%3A%20H%E1%BB%8Fi%20v%E1%BB%81%20pate',
    );
    expect(mailtoHref('ha@example.com', null)).toBe(
      'mailto:ha@example.com?subject=Re%3A%20Li%C3%AAn%20h%E1%BB%87%20t%E1%BB%AB%20website',
    );
  });
});

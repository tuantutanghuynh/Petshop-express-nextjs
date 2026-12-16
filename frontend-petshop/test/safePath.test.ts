// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test bảo mật chống chuyển hướng mở (Open Redirect) trên cả 3 hàm kiểm tra đường dẫn:
 * `safeNext`, `isSafeHref` và `safeLinkHref`.
 *
 * Lý do cần kiểm tra:
 * Trình duyệt tự động bỏ ký tự tab/xuống dòng bên trong URL và coi dấu `\` như `/`,
 * nên những chuỗi trông có vẻ bắt đầu bằng một dấu `/` (như `/\t/example.com` hay `/\example.com`)
 * thực tế sẽ đẩy người dùng sang tên miền ngoài `example.com`.
 */

import { describe, expect, it } from 'vitest';
import { safeNext } from '../lib/forms';
import { safeLinkHref } from '../lib/richText';
import { isSafeHref } from '../lib/storefront';

// Danh sách các đường dẫn đánh lừa: trông giống đường dẫn nội bộ nhưng trình duyệt sẽ mở sang example.com
const LEAVES_THE_SITE = [
  '/\t/example.com',
  '/\n/example.com',
  '/\r/example.com',
  '\t//example.com',
  '/\\example.com',
  '/\t\\example.com',
  '/.//example.com',
  '/a/..//example.com',
];

// Danh sách các đường dẫn nội bộ hợp lệ (có thể chứa query string, hash, hoặc tham số chứa //)
const STAYS = [
  '/',
  '/blog',
  '/danh-muc/meo?sort=-price#top',
  '/tim-kiem?q=pate%20mèo',
  '/a?next=//b',
];

// Nhóm test đối chiếu cùng lúc 3 hàm kiểm tra URL để đảm bảo tất cả đều chặn đường dẫn thoát khỏi site
describe('links that only look like a path on this site', () => {
  // Đầu vào: từng chuỗi nguy hiểm có thể chuyển hướng ra tên miền ngoài
  // Hành động: đưa qua cả safeNext, isSafeHref và safeLinkHref
  // Kết quả: safeNext quay về '/', isSafeHref trả false và safeLinkHref trả null
  it.each(LEAVES_THE_SITE)('refuses %j', (href) => {
    expect(safeNext(href)).toBe('/');
    expect(isSafeHref(href)).toBe(false);
    expect(safeLinkHref(href)).toBeNull();
  });

  // Đầu vào: từng đường dẫn nội bộ an toàn
  // Hành động: đưa qua cả safeNext, isSafeHref và safeLinkHref
  // Kết quả: cả ba hàm đều chấp nhận và giữ nguyên đường dẫn gốc
  it.each(STAYS)('keeps %j', (href) => {
    expect(safeNext(href)).toBe(href);
    expect(isSafeHref(href)).toBe(true);
    expect(safeLinkHref(href)).toBe(href);
  });
});

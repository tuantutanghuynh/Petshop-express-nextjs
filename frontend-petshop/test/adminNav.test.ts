// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho cấu hình thanh điều hướng bên trái của trang quản trị (`lib/adminNav.ts`).
 *
 * Mục đích:
 * - Đảm bảo thứ tự các mục menu trong sidebar luôn khớp với thiết kế wireframe (`layout.js`).
 * - Đảm bảo cơ chế nhận diện mục đang hoạt động (active): `/admin` chỉ khớp chính xác cho
 *   Tổng quan, còn các mục khác khớp cả đường dẫn con (ví dụ `/admin/posts/new` → Bài viết)
 *   nhưng không khớp nhầm chuỗi tiền tố (`/admin/postsx`).
 * - Đảm bảo cờ sẵn sàng (`isNavReady`) phản ánh đúng các trang đã hoàn thiện.
 */

import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, activeNavItem, isNavReady } from '../lib/adminNav';

// Nhóm kiểm thử danh sách mục menu, nhận diện route đang mở và trạng thái sẵn sàng của từng trang.
describe('admin nav', () => {
  // Đầu vào: hằng số `ADMIN_NAV`.
  // Hành động: trích xuất mảng `label` theo thứ tự khai báo.
  // Mong đợi: danh sách 12 mục menu xuất hiện đúng thứ tự như wireframe.
  it('lists the wireframe sections in order', () => {
    expect(ADMIN_NAV.map((i) => i.label)).toEqual([
      'Tổng quan',
      'Đơn hàng',
      'Yêu cầu báo giá',
      'Sản phẩm',
      'Danh mục & thông số',
      'Bài viết',
      'Thư viện ảnh',
      'Tin nhắn liên hệ',
      'Đăng ký nhận tin',
      'Bản tin',
      'Đánh giá',
      'Cấu hình trang chủ',
    ]);
  });

  // Đầu vào: các đường dẫn `/admin`, `/admin/posts/new`, `/admin/danh-muc` và đường dẫn giả `/admin/postsx`.
  // Hành động: gọi `activeNavItem(pathname)`.
  // Mong đợi: trả về đúng mục tương ứng cho trang chính lẫn trang con, và `undefined` khi trùng tiền tố sai ranh giới `/`.
  it('finds the current section', () => {
    expect(activeNavItem('/admin')?.label).toBe('Tổng quan');
    expect(activeNavItem('/admin/posts/new')?.label).toBe('Bài viết');
    expect(activeNavItem('/admin/danh-muc')?.label).toBe('Danh mục & thông số');
    expect(activeNavItem('/admin/postsx')).toBeUndefined();
  });

  // Đầu vào: đường dẫn của các trang đã triển khai qua các đợt (wave B, C, D1...) và một đường dẫn không tồn tại.
  // Hành động: gọi `isNavReady(pathname)`.
  // Mong đợi: trả về `true` cho các trang đã xây dựng và `false` cho trang chưa có (`/admin/khong-co`).
  it('marks which pages are built', () => {
    expect(isNavReady('/admin/san-pham')).toBe(true); // Hoàn thiện ở đợt D1
    expect(isNavReady('/admin/khong-co')).toBe(false);
    expect(isNavReady('/admin/bao-gia')).toBe(true); // Hoàn thiện ở đợt C
    expect(isNavReady('/admin/don-hang')).toBe(true); // Hoàn thiện ở đợt B
    expect(isNavReady('/admin/cau-hinh')).toBe(true);
  });

  // Đầu vào: đường dẫn `/admin/dang-ky-nhan-tin`.
  // Hành động: kiểm tra `isNavReady` và `activeNavItem`.
  // Mong đợi: trang đã sẵn sàng và khớp đúng mục `'Đăng ký nhận tin'`.
  it('lists the newsletter page and owns its URL', () => {
    expect(isNavReady('/admin/dang-ky-nhan-tin')).toBe(true);
    expect(activeNavItem('/admin/dang-ky-nhan-tin')?.label).toBe('Đăng ký nhận tin');
  });

  // Đầu vào: đường dẫn `/admin/danh-gia`.
  // Hành động: kiểm tra `isNavReady` và `activeNavItem`.
  // Mong đợi: trang đánh giá đã sẵn sàng và khớp đúng mục `'Đánh giá'`.
  it('lists the reviews page', () => {
    expect(isNavReady('/admin/danh-gia')).toBe(true);
    expect(activeNavItem('/admin/danh-gia')?.label).toBe('Đánh giá');
  });

  // Đầu vào: đường dẫn `/admin/ban-tin` cùng hai trang con `/admin/ban-tin/moi` và `/admin/ban-tin/abc`.
  // Hành động: kiểm tra `isNavReady` và `activeNavItem` cho cả trang chính lẫn trang con.
  // Mong đợi: trang bản tin đã sẵn sàng và mọi trang con đều tô sáng mục `'Bản tin'`.
  it('lists the campaigns page and owns its sub-pages', () => {
    expect(isNavReady('/admin/ban-tin')).toBe(true);
    expect(activeNavItem('/admin/ban-tin/moi')?.label).toBe('Bản tin');
    expect(activeNavItem('/admin/ban-tin/abc')?.label).toBe('Bản tin');
  });
});

// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các hàm xử lý thư viện ảnh admin (`lib/adminGallery.ts`).
 *
 * Mục đích:
 * - Đảm bảo form thêm/sửa ảnh thư viện (spec 2026-11-10) kiểm tra hợp lệ khớp với giới hạn
 *   ở backend (`routes/gallery.route.ts`).
 * - Đảm bảo chuyển đổi dữ liệu hai chiều giữa state form và payload API (trim khoảng trắng,
 *   biến tiêu đề rỗng thành `null` khi gửi lên và về `''` khi nạp vào form).
 * - Đảm bảo đọc/tạo URL phân trang cho màn hình `/admin/gallery` an toàn với giá trị sai.
 */

import { describe, expect, it } from 'vitest';
import {
  GALLERY_LIMITS,
  GALLERY_PAGE_SIZE,
  galleryAdminHref,
  galleryApiPath,
  galleryBody,
  galleryToForm,
  parseGalleryPage,
  validateGalleryForm,
} from '../lib/adminGallery';
import type { GalleryItem } from '../lib/types';

// Dữ liệu form ảnh hợp lệ chuẩn (có URL ảnh và mô tả altText, không bắt buộc tiêu đề).
const ok = {
  imageUrl: 'https://res.cloudinary.com/demo/meo.jpg',
  title: '',
  altText: 'Mèo con nằm ngủ',
};

// Nhóm kiểm thử kiểm tra tính hợp lệ của form ảnh thư viện.
describe('validateGalleryForm', () => {
  // Đầu vào: ảnh có đầy đủ `imageUrl` và `altText`, để trống `title`.
  // Hành động: gọi `validateGalleryForm(ok)`.
  // Mong đợi: hợp lệ, trả về object lỗi rỗng `{}`.
  it('accepts a photo with alt text and no title', () => {
    expect(validateGalleryForm(ok)).toEqual({});
  });

  // Đầu vào: thiếu `imageUrl` hoặc `altText` chỉ toàn khoảng trắng.
  // Hành động: gọi `validateGalleryForm(...)` cho từng trường hợp thiếu.
  // Mong đợi: báo lỗi tiếng Việt tương ứng cho từng trường bắt buộc.
  it('needs an image and alt text', () => {
    expect(validateGalleryForm({ ...ok, imageUrl: '' })).toEqual({
      imageUrl: 'Chọn ảnh',
    });
    expect(validateGalleryForm({ ...ok, altText: '   ' })).toEqual({
      altText: 'Nhập mô tả ảnh',
    });
  });

  // Đầu vào: `altText` và `title` ở đúng ngưỡng tối đa, sau đó vượt quá đúng 1 ký tự (201 và 121).
  // Hành động: gọi `validateGalleryForm(...)` tại các giá trị biên.
  // Mong đợi: chấp nhận đúng giới hạn cho phép và báo lỗi khi vượt quá 1 ký tự.
  it('allows the limits and refuses one character more', () => {
    expect(
      validateGalleryForm({
        ...ok,
        altText: 'a'.repeat(GALLERY_LIMITS.alt),
        title: 'a'.repeat(GALLERY_LIMITS.title),
      }),
    ).toEqual({});
    expect(validateGalleryForm({ ...ok, altText: 'a'.repeat(201) })).toEqual({
      altText: 'Tối đa 200 ký tự',
    });
    expect(validateGalleryForm({ ...ok, title: 'a'.repeat(121) })).toEqual({
      title: 'Tối đa 120 ký tự',
    });
  });
});

// Nhóm kiểm thử chuyển đổi dữ liệu giữa form UI và payload/bản ghi API.
describe('galleryBody / galleryToForm', () => {
  // Đầu vào: các giá trị form có khoảng trắng thừa ở hai đầu và tiêu đề rỗng/có chữ.
  // Hành động: gọi `galleryBody(...)`.
  // Mong đợi: cắt khoảng trắng thừa ở tất cả trường, chuyển tiêu đề rỗng thành `null` để lưu DB sạch.
  it('trims and sends an empty title as null', () => {
    expect(galleryBody({ imageUrl: ' u ', title: '  ', altText: ' Mèo ' })).toEqual({
      imageUrl: 'u',
      title: null,
      altText: 'Mèo',
    });
    expect(galleryBody({ ...ok, title: ' Bé Miu ' }).title).toBe('Bé Miu');
  });

  // Đầu vào: một bản ghi `GalleryItem` có `title: null` và trường hợp tạo mới (`null`).
  // Hành động: gọi `galleryToForm(item)` và `galleryToForm(null)`.
  // Mong đợi: chuyển `title: null` thành chuỗi rỗng `''` cho input điều khiển, và khởi tạo form trắng khi truyền `null`.
  it('fills the form from a stored photo', () => {
    const item: GalleryItem = {
      id: '1',
      title: null,
      imageUrl: 'u',
      altText: 'a',
    };
    expect(galleryToForm(item)).toEqual({
      imageUrl: 'u',
      title: '',
      altText: 'a',
    });
    expect(galleryToForm(null)).toEqual({
      imageUrl: '',
      title: '',
      altText: '',
    });
  });
});

// Nhóm kiểm thử đọc số trang từ URL và dựng đường dẫn trang/API cho danh sách ảnh.
describe('gallery list URLs', () => {
  // Đầu vào: query hợp lệ (`page=3`), nhiều giá trị lỗi (rỗng, 0, âm, thập phân, chữ), và số trang 1, 2.
  // Hành động: gọi `parseGalleryPage`, `galleryAdminHref` và `galleryApiPath`.
  // Mong đợi: đọc đúng trang hợp lệ, rơi về trang 1 khi gặp query bẩn, trang 1 bỏ `?page=1` và API gắn đúng `pageSize`.
  it('reads the page from the URL and builds one address per page', () => {
    expect(parseGalleryPage(new URLSearchParams('page=3'))).toBe(3);

    // Mọi tham số trang không phải số nguyên dương đều phải fallback về trang 1.
    for (const bad of ['', 'page=0', 'page=-2', 'page=1.5', 'page=abc'])
      expect(parseGalleryPage(new URLSearchParams(bad)), bad).toBe(1);

    expect(galleryAdminHref(1)).toBe('/admin/gallery');
    expect(galleryAdminHref(2)).toBe('/admin/gallery?page=2');
    expect(galleryApiPath(2)).toBe(`/gallery?page=2&pageSize=${GALLERY_PAGE_SIZE}`);
  });
});

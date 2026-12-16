// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Quy tắc kiểm tra form ảnh, chuẩn bị payload và phân trang URL cho trang thư viện ảnh (/admin/gallery).
// Backend (routes/gallery.route.ts) áp dụng cùng giới hạn; kiểm tra ở đây giúp báo lỗi sớm trước khi gửi API.

import type { FieldErrors } from './forms';
import type { GalleryItem } from './types';

// Giới hạn độ dài ký tự cho tiêu đề và mô tả thay thế (alt text) của ảnh.
export const GALLERY_LIMITS = { title: 120, alt: 200 } as const;

export type GalleryFormValues = {
  imageUrl: string;
  title: string;
  altText: string;
};

// Chuyển dữ liệu ảnh từ API sang giá trị khởi tạo cho form (hoặc form rỗng khi thêm mới).
export function galleryToForm(item: GalleryItem | null): GalleryFormValues {
  return {
    imageUrl: item?.imageUrl ?? '',
    title: item?.title ?? '',
    altText: item?.altText ?? '',
  };
}

// Kiểm tra dữ liệu hợp lệ của form thư viện ảnh trước khi gửi lên server.
export function validateGalleryForm(v: GalleryFormValues): FieldErrors {
  const errors: FieldErrors = {};

  if (!v.imageUrl.trim()) {
    errors.imageUrl = 'Chọn ảnh';
  }

  const alt = v.altText.trim();
  if (!alt) {
    errors.altText = 'Nhập mô tả ảnh';
  } else if (alt.length > GALLERY_LIMITS.alt) {
    errors.altText = `Tối đa ${GALLERY_LIMITS.alt} ký tự`;
  }

  if (v.title.trim().length > GALLERY_LIMITS.title) {
    errors.title = `Tối đa ${GALLERY_LIMITS.title} ký tự`;
  }

  return errors;
}

// Chuẩn hóa dữ liệu form thành body gửi API (cắt khoảng trắng thừa và đổi tiêu đề rỗng thành null).
export function galleryBody(v: GalleryFormValues): {
  imageUrl: string;
  title: string | null;
  altText: string;
} {
  return {
    imageUrl: v.imageUrl.trim(),
    title: v.title.trim() || null,
    altText: v.altText.trim(),
  };
}

// Số trang của /admin/gallery được lưu trên URL để nút Back/Forward và tải lại trang giữ nguyên vị trí.
export const GALLERY_PAGE_SIZE = 24;
const GALLERY_BASE = '/admin/gallery';

// Đọc số trang từ query URL, mặc định về trang 1 nếu không hợp lệ.
export function parseGalleryPage(sp: URLSearchParams): number {
  const page = Number(sp.get('page'));
  return Number.isInteger(page) && page > 1 ? page : 1;
}

// Tạo đường dẫn trang quản lý thư viện ảnh theo số trang (bỏ query khi ở trang 1).
export function galleryAdminHref(page: number): string {
  return page > 1 ? `${GALLERY_BASE}?page=${page}` : GALLERY_BASE;
}

// Tạo đường dẫn API lấy danh sách ảnh theo trang hiện tại.
export function galleryApiPath(page: number): string {
  return `/gallery?page=${page}&pageSize=${GALLERY_PAGE_SIZE}`;
}

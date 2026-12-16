// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Các hằng số giới hạn, phân trang, sắp xếp và tải ảnh cho tính năng đánh giá sản phẩm
// (spec 2026-11-10, ADR-027).

// Giới hạn độ dài nội dung, số ảnh đính kèm và phản hồi của đánh giá.
export const REVIEW_LIMITS = {
  contentMin: 10,
  contentMax: 2000,
  images: 3,
  reply: 1000,
} as const;

// Cấu hình phân trang mặc định và tối đa cho danh sách đánh giá.
export const REVIEW_PAGE_SIZE = 10;
export const REVIEW_MAX_PAGE_SIZE = 20;
export const REVIEW_ADMIN_PAGE_SIZE = 20;

// Các kiểu sắp xếp danh sách đánh giá hợp lệ.
export const REVIEW_SORTS = ['newest', 'highest', 'lowest'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

// Giới hạn tải ảnh của khách hàng: dung lượng nhỏ hơn ảnh admin và giới hạn lượt tải mỗi giờ.
export const REVIEW_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const REVIEW_IMAGE_UPLOADS_PER_HOUR = 10;

// Tên hiển thị mặc định khi khách hàng không để lại tên.
export const REVIEW_AUTHOR_FALLBACK = 'Khách hàng';

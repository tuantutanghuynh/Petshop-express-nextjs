// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Quy tắc lọc, đồng bộ URL/API và kiểm tra phản hồi cho trang duyệt đánh giá /admin/danh-gia
// (ADR-027, test/adminReviews.test.ts). Mặc định mở hàng chờ PENDING; bộ lọc sao dùng tham số "sao".

import type { ReviewStatus } from './types';

// Các tab trạng thái đánh giá hiển thị trên giao diện quản trị.
export const REVIEW_TABS = [
  { key: 'PENDING', label: 'Chờ duyệt' },
  { key: 'APPROVED', label: 'Đã duyệt' },
  { key: 'HIDDEN', label: 'Đã ẩn' },
  { key: 'all', label: 'Tất cả' },
] as const;

export type ReviewTab = (typeof REVIEW_TABS)[number]['key'];

export type ReviewsAdminQuery = {
  tab: ReviewTab;
  rating: number | null;
  page: number;
};

export const REVIEWS_ADMIN_PAGE_SIZE = 20;
export const REPLY_MAX = 1000;

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  HIDDEN: 'Đã ẩn',
};

const BASE = '/admin/danh-gia';

// Đọc tab, số sao lọc ("sao") và số trang hiện tại từ URL.
export function parseReviewsQuery(sp: URLSearchParams): ReviewsAdminQuery {
  const page = Number(sp.get('page'));
  const rating = Number(sp.get('sao'));

  return {
    tab: REVIEW_TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'PENDING',
    rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

// Tạo đường dẫn URL cho trang /admin/danh-gia, bỏ qua các giá trị mặc định.
export function reviewsAdminHref(q: ReviewsAdminQuery): string {
  const p = new URLSearchParams();

  if (q.tab !== 'PENDING') {
    p.set('tab', q.tab);
  }
  if (q.rating) {
    p.set('sao', String(q.rating));
  }
  if (q.page > 1) {
    p.set('page', String(q.page));
  }

  const qs = p.toString();
  return qs ? `${BASE}?${qs}` : BASE;
}

// Tạo đường dẫn gọi API lấy danh sách đánh giá theo bộ lọc hiện tại.
export function reviewsAdminApiPath(q: ReviewsAdminQuery): string {
  const p = new URLSearchParams({
    page: String(q.page),
    pageSize: String(REVIEWS_ADMIN_PAGE_SIZE),
  });

  if (q.tab !== 'all') {
    p.set('status', q.tab);
  }
  if (q.rating) {
    p.set('rating', String(q.rating));
  }

  return `/reviews/admin?${p}`;
}

// Kiểm tra độ dài câu trả lời của shop; trả về null nếu hợp lệ
// (chuỗi rỗng được chấp nhận để xoá phản hồi cũ của shop).
export function validateReply(text: string): string | null {
  return text.trim().length > REPLY_MAX
    ? `Tối đa ${REPLY_MAX.toLocaleString('vi-VN')} ký tự`
    : null;
}

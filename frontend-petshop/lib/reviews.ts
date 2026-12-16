// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Hằng số, kiểm tra hợp lệ và các hàm tiện ích cho tính năng đánh giá sản phẩm (ADR-027).
// Giới hạn đồng bộ với backend/constants/review.ts để báo lỗi ngay trên từng trường nhập liệu.

import type { FieldErrors } from './forms';

// Giới hạn dung lượng ảnh đặt ở 4MB (thấp hơn mức 5MB của backend) vì ảnh đi qua Next.js
// và Vercel từ chối request body lớn hơn khoảng 4.5MB.
export const REVIEW_LIMITS = {
  contentMin: 10,
  contentMax: 2000,
  images: 3,
  imageBytes: 4 * 1024 * 1024,
} as const;

export const REVIEW_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const REVIEWS_PAGE_SIZE = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Kiểm tra chuỗi có đúng định dạng UUID của đánh giá hoặc sản phẩm hay không.
export const isReviewId = (v: string) => UUID.test(v);
export const isProductId = (v: string) => UUID.test(v);

// Tính điểm đánh giá trung bình làm tròn 1 chữ số thập phân.
// Trả về null khi chưa có đánh giá được duyệt để ẩn sao và không xuất aggregateRating
// trong dữ liệu cấu trúc (.claude/rules/seo.md: không gắn rating khi chưa có đánh giá).
export function averageOf(p: { reviewCount?: number; ratingSum?: number }): number | null {
  if (!p.reviewCount || !p.ratingSum) {
    return null;
  }

  return Math.round((p.ratingSum / p.reviewCount) * 10) / 10;
}

// Định dạng điểm đánh giá theo chuẩn tiếng Việt với đúng 1 chữ số thập phân.
export const formatRating = (n: number) =>
  n.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Tạo danh sách phân bổ đánh giá từ 5 sao xuống 1 sao kèm số lượng và tỉ lệ phần trăm.
export function distributionRows(distribution: Record<number | string, number>, total: number) {
  return [5, 4, 3, 2, 1].map((stars) => {
    const count = Number(distribution[stars] ?? 0);
    return {
      stars,
      count,
      percent: total > 0 ? Math.round((count / total) * 100) : 0,
    };
  });
}

export type ReviewSortKey = 'newest' | 'highest' | 'lowest';

export type ReviewsQuery = {
  rating?: number;
  hasImages?: boolean;
  sort?: ReviewSortKey;
  page?: number;
};

export const REVIEW_SORT_LABELS: Record<ReviewSortKey, string> = {
  newest: 'Mới nhất',
  highest: 'Nhiều sao nhất',
  lowest: 'Ít sao nhất',
};

// Tạo đường dẫn API lấy danh sách đánh giá sản phẩm kèm bộ lọc sao, có ảnh, sắp xếp và phân trang.
export function reviewsApiPath(slug: string, q: ReviewsQuery): string {
  const p = new URLSearchParams({
    page: String(q.page ?? 1),
    pageSize: String(REVIEWS_PAGE_SIZE),
  });

  if (q.rating) {
    p.set('rating', String(q.rating));
  }
  if (q.hasImages) {
    p.set('hasImages', 'true');
  }
  if (q.sort && q.sort !== 'newest') {
    p.set('sort', q.sort);
  }

  return `/products/${encodeURIComponent(slug)}/reviews?${p}`;
}

export type ReviewFormValues = {
  rating: number;
  content: string;
  images: string[];
};

// Kiểm tra hợp lệ dữ liệu form gửi đánh giá sản phẩm (số sao, độ dài nội dung, số lượng ảnh).
export function validateReviewForm(v: ReviewFormValues): FieldErrors {
  const errors: FieldErrors = {};

  if (!Number.isInteger(v.rating) || v.rating < 1 || v.rating > 5) {
    errors.rating = 'Chọn số sao';
  }

  const text = v.content.trim();
  if (text.length < REVIEW_LIMITS.contentMin) {
    errors.content = `Viết ít nhất ${REVIEW_LIMITS.contentMin} ký tự`;
  } else if (text.length > REVIEW_LIMITS.contentMax) {
    errors.content = `Tối đa ${REVIEW_LIMITS.contentMax.toLocaleString('vi-VN')} ký tự`;
  }

  if (v.images.length > REVIEW_LIMITS.images) {
    errors.images = `Tối đa ${REVIEW_LIMITS.images} ảnh`;
  }

  return errors;
}

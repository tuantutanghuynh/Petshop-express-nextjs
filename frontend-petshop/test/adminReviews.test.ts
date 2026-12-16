// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho trang quản lý đánh giá của admin (`/admin/danh-gia`, ADR-027).
 *
 * Kiểm tra hai phần cốt lõi:
 * 1. Quản lý trạng thái bộ lọc danh sách trên URL (tab trạng thái, số sao, số trang)
 *    để luôn mở mặc định ở hàng đợi chờ duyệt và đồng bộ đường dẫn UI <-> API backend.
 * 2. Kiểm tra hợp lệ nội dung phản hồi của admin (`validateReply`).
 */
import { describe, expect, it } from 'vitest';
import {
  REVIEW_TABS,
  parseReviewsQuery,
  reviewsAdminHref,
  reviewsAdminApiPath,
  validateReply,
} from '../lib/adminReviews';

// Nhóm test trạng thái bộ lọc danh sách đánh giá trên trang admin (tab, số sao, phân trang).
describe('admin reviews list state', () => {
  // Bối cảnh: URL không có query param → Kiểm tra danh sách tab & parse query rỗng
  // → Mong đợi: 4 tab đúng nhãn tiếng Việt và mặc định mở ở tab PENDING, không lọc sao, trang 1.
  it('opens on the waiting queue', () => {
    expect(REVIEW_TABS.map((t) => t.label)).toEqual([
      'Chờ duyệt',
      'Đã duyệt',
      'Đã ẩn',
      'Tất cả',
    ]);
    expect(parseReviewsQuery(new URLSearchParams(''))).toEqual({
      tab: 'PENDING',
      rating: null,
      page: 1,
    });
  });

  // Bối cảnh: URL chứa tham số hợp lệ và tham số rác (tab sai, sao ngoài 1-5, trang âm)
  // → Gọi parseReviewsQuery
  // → Mong đợi: đọc đúng giá trị hợp lệ và fallback về mặc định khi gặp giá trị rác.
  it('reads tab, stars and page, ignoring junk', () => {
    expect(parseReviewsQuery(new URLSearchParams('tab=HIDDEN&sao=2&page=3'))).toEqual({
      tab: 'HIDDEN',
      rating: 2,
      page: 3,
    });
    expect(parseReviewsQuery(new URLSearchParams('tab=x&sao=9&page=-2'))).toEqual({
      tab: 'PENDING',
      rating: null,
      page: 1,
    });
  });

  // Bối cảnh: Trạng thái lọc mặc định và trạng thái lọc tuỳ chỉnh (tất cả tab, lọc theo sao, trang 2)
  // → Gọi reviewsAdminHref (tạo link trang admin) và reviewsAdminApiPath (tạo endpoint gọi API)
  // → Mong đợi: URL gọn gàng (bỏ query mặc định trên UI) và API path truyền đủ tham số tương ứng.
  it('writes the admin URL and the API path', () => {
    // Trạng thái mặc định tạo URL gốc không có query thừa.
    expect(reviewsAdminHref({ tab: 'PENDING', rating: null, page: 1 })).toBe('/admin/danh-gia');
    expect(reviewsAdminHref({ tab: 'all', rating: 1, page: 2 })).toBe(
      '/admin/danh-gia?tab=all&sao=1&page=2',
    );

    // Đường dẫn API luôn gắn page & pageSize; tab 'all' thì không gửi param status.
    expect(reviewsAdminApiPath({ tab: 'PENDING', rating: null, page: 1 })).toBe(
      '/reviews/admin?page=1&pageSize=20&status=PENDING',
    );
    expect(reviewsAdminApiPath({ tab: 'all', rating: 4, page: 2 })).toBe(
      '/reviews/admin?page=2&pageSize=20&rating=4',
    );
  });
});

// Nhóm test kiểm tra hợp lệ nội dung phản hồi đánh giá từ phía admin.
describe('validateReply', () => {
  // Bối cảnh: Chuỗi rỗng (để xoá phản hồi), chuỗi ngắn hợp lệ, và chuỗi 1001 ký tự
  // → Gọi validateReply
  // → Mong đợi: trả null khi rỗng hoặc <= 1000 ký tự; báo lỗi khi vượt quá 1000 ký tự.
  it('allows an empty reply (clears it) and refuses over 1000 characters', () => {
    expect(validateReply('')).toBeNull();
    expect(validateReply('Cảm ơn bạn!')).toBeNull();
    expect(validateReply('x'.repeat(1001))).toBe('Tối đa 1.000 ký tự');
  });
});

// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho các hàm tiện ích xử lý đánh giá sản phẩm ngoài trang bán hàng (ADR-027).
 *
 * Mục tiêu kiểm thử:
 * - Tính điểm trung bình chính xác, trung thực (không hiển thị sao khi chưa có đánh giá duyệt).
 * - Định dạng điểm số theo chuẩn dấu phẩy thập phân tiếng Việt.
 * - Tính bảng phân bố tỷ lệ phần trăm từ 5 sao xuống 1 sao.
 * - Tạo đường dẫn gọi API lấy danh sách đánh giá có lọc, sắp xếp và phân trang.
 * - Kiểm tra hợp lệ dữ liệu biểu mẫu đánh giá ở phía client khớp với quy định của API.
 */

import { describe, expect, it } from 'vitest';
import {
  averageOf,
  distributionRows,
  formatRating,
  reviewsApiPath,
  validateReviewForm,
} from '../lib/reviews';

// Nhóm test kiểm tra hàm tính điểm đánh giá trung bình từ tổng số sao và số lượt đánh giá
describe('averageOf', () => {
  // Đầu vào: chưa có đánh giá nào được duyệt (reviewCount = 0 hoặc object rỗng)
  // Hành động: gọi averageOf
  // Kết quả: trả về null để giao diện ẩn số sao và không xuất JSON-LD aggregateRating
  it('is null without approved reviews (no stars, no schema)', () => {
    expect(averageOf({ reviewCount: 0, ratingSum: 0 })).toBeNull();
    expect(averageOf({})).toBeNull();
  });

  // Đầu vào: tổng điểm và số lượt đánh giá hợp lệ (14/3 và 16/4)
  // Hành động: gọi averageOf
  // Kết quả: làm tròn tới 1 chữ số thập phân (4.7 và 4)
  it('rounds to one decimal', () => {
    expect(averageOf({ reviewCount: 3, ratingSum: 14 })).toBe(4.7);
    expect(averageOf({ reviewCount: 4, ratingSum: 16 })).toBe(4);
  });
});

// Nhóm test kiểm tra định dạng hiển thị điểm đánh giá theo chuẩn tiếng Việt
describe('formatRating', () => {
  // Đầu vào: số thập phân (4.7) và số nguyên (4)
  // Hành động: gọi formatRating
  // Kết quả: luôn có 1 chữ số sau dấu phẩy thập phân ('4,7', '4,0')
  it('uses a Vietnamese decimal comma', () => {
    expect(formatRating(4.7)).toBe('4,7');
    expect(formatRating(4)).toBe('4,0');
  });
});

// Nhóm test kiểm tra hàm tạo các dòng thống kê phân bố sao (từ 5 sao xuống 1 sao)
describe('distributionRows', () => {
  // Đầu vào: bảng đếm số lượt theo từng mức sao với tổng cộng 4 đánh giá
  // Hành động: gọi distributionRows
  // Kết quả: trả về đủ 5 dòng theo thứ tự từ 5 đến 1 sao kèm phần trăm làm tròn số nguyên
  it('lists 5 to 1 stars with whole percentages', () => {
    expect(distributionRows({ 1: 0, 2: 1, 3: 0, 4: 1, 5: 2 }, 4)).toEqual([
      { stars: 5, count: 2, percent: 50 },
      { stars: 4, count: 1, percent: 25 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 1, percent: 25 },
      { stars: 1, count: 0, percent: 0 },
    ]);
  });

  // Đầu vào: không có đánh giá nào (mọi mức sao đều 0 và tổng = 0)
  // Hành động: gọi distributionRows
  // Kết quả: tất cả các dòng đều có percent = 0 (không bị chia cho 0 thành NaN)
  it('is all zero without reviews', () => {
    expect(
      distributionRows({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, 0).every((r) => r.percent === 0),
    ).toBe(true);
  });
});

// Nhóm test kiểm tra hàm ghép URL truy vấn API danh sách đánh giá sản phẩm
describe('reviewsApiPath', () => {
  // Đầu vào: slug sản phẩm kèm tuỳ chọn mặc định hoặc đầy đủ bộ lọc (sao, có ảnh, sắp xếp, trang)
  // Hành động: gọi reviewsApiPath
  // Kết quả: sinh đúng query string phân trang mặc định và các tham số lọc đã chọn
  it('asks the API for a filtered, sorted page', () => {
    expect(reviewsApiPath('pate-meo', {})).toBe('/products/pate-meo/reviews?page=1&pageSize=10');
    expect(
      reviewsApiPath('pate-meo', { rating: 5, hasImages: true, sort: 'lowest', page: 2 }),
    ).toBe('/products/pate-meo/reviews?page=2&pageSize=10&rating=5&hasImages=true&sort=lowest');
  });
});

// Nhóm test kiểm tra hàm validate dữ liệu biểu mẫu gửi đánh giá trước khi gọi API
describe('validateReviewForm', () => {
  // Mẫu dữ liệu đánh giá hợp lệ dùng làm nền để ghi đè từng trường lỗi
  const ok = { rating: 5, content: 'Mèo nhà mình rất thích.', images: [] as string[] };

  // Đầu vào: dữ liệu đánh giá đầy đủ, đúng giới hạn
  // Hành động: gọi validateReviewForm
  // Kết quả: trả về object lỗi rỗng {}
  it('accepts a complete review', () => {
    expect(validateReviewForm(ok)).toEqual({});
  });

  // Đầu vào: từng trường bị vi phạm (chưa chọn sao, nội dung quá ngắn/quá dài, vượt quá 3 ảnh)
  // Hành động: ghép phần dữ liệu lỗi vào mẫu hợp lệ rồi gọi validateReviewForm
  // Kết quả: trả về đúng thông báo lỗi tiếng Việt tương ứng với trường vi phạm
  it.each([
    [{ rating: 0 }, 'rating', 'Chọn số sao'],
    [{ content: 'Tốt' }, 'content', 'Viết ít nhất 10 ký tự'],
    [{ content: 'x'.repeat(2001) }, 'content', 'Tối đa 2.000 ký tự'],
    [{ images: ['a', 'b', 'c', 'd'] }, 'images', 'Tối đa 3 ảnh'],
  ])('refuses %j', (patch, field, message) => {
    expect(validateReviewForm({ ...ok, ...patch })[field]).toBe(message);
  });
});

// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm tiện ích xử lý logic giỏ hàng trong `lib/cart.ts`.
 * Đảm bảo việc đếm số lượng hiển thị trên badge, diễn giải cảnh báo tồn kho từ backend,
 * giới hạn số lượng mua, kiểm tra định dạng ID dòng giỏ hàng và hiển thị nhãn biến thể hoạt động đúng.
 */
import { describe, expect, it } from 'vitest';
import {
  cartCount,
  isCartItemId,
  lineIssue,
  maxQuantity,
  variantLabel,
} from '../lib/cart';

// Nhóm test kiểm tra hàm tính tổng số lượng sản phẩm trong giỏ (hiển thị trên biểu tượng giỏ hàng)
describe('cartCount', () => {
  // Đầu vào: giỏ hàng null hoặc giỏ có nhiều dòng sản phẩm -> gọi cartCount -> trả về 0 hoặc tổng số đơn vị (không phải số dòng)
  it('counts units, not lines (the badge shows how many things are in the cart)', () => {
    expect(cartCount(null)).toBe(0);
    expect(cartCount({ items: [{ quantity: 2 }, { quantity: 3 }] })).toBe(5);
  });
});

// Nhóm test kiểm tra việc chuyển đổi mã cảnh báo tồn kho từ backend thành thông báo dễ hiểu cho khách hàng
describe('lineIssue', () => {
  // Đầu vào: dòng sản phẩm không có cảnh báo hoặc có các mã UNAVAILABLE / OUT_OF_STOCK / INSUFFICIENT_STOCK
  // -> gọi lineIssue -> trả về null nếu hợp lệ, hoặc câu thông báo tiếng Việt hướng dẫn cách xử lý
  it('explains each backend warning in words the customer can act on', () => {
    expect(lineIssue({ warnings: [], available: 5, quantity: 1 })).toBeNull();
    expect(lineIssue({ warnings: ['UNAVAILABLE'], available: 5, quantity: 1 })).toMatch(
      /không còn bán/,
    );
    expect(lineIssue({ warnings: ['OUT_OF_STOCK'], available: 0, quantity: 1 })).toMatch(
      /hết hàng/,
    );
    expect(
      lineIssue({ warnings: ['INSUFFICIENT_STOCK'], available: 2, quantity: 5 }),
    ).toBe('Chỉ còn 2 sản phẩm — giảm số lượng để đặt hàng.');
  });
});

// Nhóm test kiểm tra hàm tính số lượng tối đa cho phép chọn trên một dòng sản phẩm
describe('maxQuantity', () => {
  // Đầu vào: số lượng tồn kho vượt trần (500), tồn kho bình thường (3) và hết hàng (0)
  // -> gọi maxQuantity -> chặn trên theo giới hạn 99 của backend, theo tồn kho thực tế và tối thiểu luôn là 1
  it('caps at the backend line limit of 99 and at what is in stock, never below 1', () => {
    expect(maxQuantity(500)).toBe(99);
    expect(maxQuantity(3)).toBe(3);
    expect(maxQuantity(0)).toBe(1);
  });
});

// Nhóm test kiểm tra hàm xác thực ID của dòng sản phẩm trong giỏ hàng trước khi ghép vào đường dẫn API
describe('isCartItemId', () => {
  // Đầu vào: một UUID hợp lệ do backend cấp và danh sách chuỗi rỗng / ký tự đặc biệt / quá dài
  // -> gọi isCartItemId -> chỉ chấp nhận ID hợp lệ, chặn các chuỗi có nguy cơ làm lệch URL (path traversal)
  it('accepts ids the backend issues and nothing that could change the backend path', () => {
    expect(isCartItemId('0b5f8e5e-1c1d-4a2b-9c3d-123456789abc')).toBe(true);
    for (const bad of ['', '../orders', 'a/b', 'a?x=1', 'x'.repeat(65)])
      expect(isCartItemId(bad)).toBe(false);
  });
});

// Nhóm test kiểm tra hàm lấy tên hiển thị của biến thể sản phẩm
describe('variantLabel', () => {
  // Đầu vào: biến thể có thuộc tính label và biến thể không có label
  // -> gọi variantLabel -> ưu tiên trả về label, nếu không có thì dùng mã SKU làm nhãn thay thế
  it('uses the label attribute, else the SKU', () => {
    expect(
      variantLabel({ sku: 'S1', variantAttributes: { label: 'Gói 85g' } }),
    ).toBe('Gói 85g');
    expect(variantLabel({ sku: 'S1', variantAttributes: {} })).toBe('S1');
  });
});

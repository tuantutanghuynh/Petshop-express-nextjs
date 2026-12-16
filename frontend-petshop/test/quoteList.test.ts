// [Giai đoạn 11 — Frontend Test: Blog, Báo giá, Liên hệ & Bản tin] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho danh sách "Nhờ tư vấn" (`lib/quoteList.ts`) và hàm điền sẵn thông tin form báo giá.
 *
 * Mục đích:
 * - Danh sách sản phẩm khách chọn để nhờ tư vấn được lưu tạm trong `sessionStorage` trong lúc duyệt web
 *   và gửi kèm khi khách nộp yêu cầu báo giá.
 * - Dù backend luôn kiểm soát giới hạn và tính lại giá, phía client vẫn cần giữ dữ liệu gọn gàng:
 *   cộng dồn số lượng cùng biến thể, giới hạn số lượng 1–99, giới hạn tổng số dòng theo `MAX_QUOTE_ITEMS`,
 *   xóa/dọn sạch danh sách và chống crash khi `sessionStorage` chứa dữ liệu rác.
 * - Kiểm tra logic tự điền sẵn thông tin liên hệ (`quotePrefill`) từ hồ sơ tài khoản và đơn hàng gần nhất.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_QUOTE_ITEMS,
  addToQuote,
  clearQuote,
  quotePrefill,
  readQuote,
  removeFromQuote,
  setQuoteQuantity,
  type QuoteItem,
} from '../lib/quoteList';

// Hàm trợ giúp tạo nhanh một mục sản phẩm hợp lệ cho danh sách tư vấn, cho phép ghi đè từng trường
const item = (
  variantId: string,
  over: Partial<QuoteItem> = {},
): QuoteItem => ({
  variantId,
  productName: 'Pate mèo',
  label: 'Lon 170g',
  price: 28000,
  slug: 'pate-meo',
  quantity: 1,
  ...over,
});

// Xóa sạch `sessionStorage` trước mỗi test để các kịch bản độc lập, không bị rò rỉ dữ liệu cũ
beforeEach(() => sessionStorage.clear());

// Nhóm kiểm thử các thao tác thêm, cập nhật, giới hạn, xóa và khôi phục an toàn trên danh sách tư vấn
describe('quote list', () => {
  // Đầu vào: thêm `v1` (số lượng 1), thêm tiếp `v1` (số lượng 2), và thêm biến thể mới `v2` (số lượng 1)
  // Hành động: gọi `addToQuote` rồi đọc lại danh sách bằng `readQuote`
  // Kết quả mong đợi: `v1` được cộng dồn thành 3 (không bị tạo dòng trùng), `v2` giữ số lượng 1
  it('adds an item, and adds to the quantity when the same variant comes again', () => {
    addToQuote(item('v1'));
    addToQuote(item('v1', { quantity: 2 }));
    addToQuote(item('v2'));
    expect(readQuote().map((i) => [i.variantId, i.quantity])).toEqual([
      ['v1', 3],
      ['v2', 1],
    ]);
  });

  // Đầu vào: số lượng vượt quá 99 (500) và số lượng nhỏ hơn 1 (0)
  // Hành động: thêm vào danh sách rồi cập nhật bằng `setQuoteQuantity`
  // Kết quả mong đợi: số lượng tự động được kẹp trong khoảng hợp lệ từ 1 đến 99
  it('clamps quantities to 1–99', () => {
    addToQuote(item('v1', { quantity: 500 }));
    expect(readQuote()[0].quantity).toBe(99);
    setQuoteQuantity('v1', 0);
    expect(readQuote()[0].quantity).toBe(1);
  });

  // Đầu vào: cố thêm nhiều hơn mức trần `MAX_QUOTE_ITEMS` của backend (dư thêm 5 biến thể)
  // Hành động: lặp gọi `addToQuote` với các `variantId` khác nhau
  // Kết quả mong đợi: danh sách chỉ giữ tối đa đúng `MAX_QUOTE_ITEMS` phần tử
  it('keeps at most the backend limit of items', () => {
    for (let i = 0; i < MAX_QUOTE_ITEMS + 5; i += 1)
      addToQuote(item(`v${i}`));
    expect(readQuote()).toHaveLength(MAX_QUOTE_ITEMS);
  });

  // Đầu vào: danh sách đang có 2 biến thể `v1` và `v2`
  // Hành động: xóa lẻ `v1` bằng `removeFromQuote`, sau đó xóa toàn bộ bằng `clearQuote`
  // Kết quả mong đợi: sau khi xóa lẻ chỉ còn `v2`; sau khi xóa toàn bộ trả về mảng rỗng `[]`
  it('removes and clears', () => {
    addToQuote(item('v1'));
    addToQuote(item('v2'));
    removeFromQuote('v1');
    expect(readQuote().map((i) => i.variantId)).toEqual(['v2']);
    clearQuote();
    expect(readQuote()).toEqual([]);
  });

  // Đầu vào: `sessionStorage` chứa chuỗi JSON hỏng hoặc mảng trộn lẫn phần tử sai cấu trúc và phần tử hợp lệ
  // Hành động: gọi `readQuote`
  // Kết quả mong đợi: không ném lỗi; trả về `[]` khi JSON lỗi và tự lọc bỏ phần tử hỏng, giữ lại phần tử hợp lệ
  it('survives garbage in storage', () => {
    // Trường hợp 1: chuỗi không phải JSON hợp lệ
    sessionStorage.setItem('quote-list', '{not json');
    expect(readQuote()).toEqual([]);

    // Trường hợp 2: JSON hợp lệ nhưng có phần tử sai kiểu (`variantId` là số thay vì chuỗi)
    sessionStorage.setItem(
      'quote-list',
      JSON.stringify([{ variantId: 1 }, item('ok')]),
    );
    expect(readQuote().map((i) => i.variantId)).toEqual(['ok']);
  });
});

// Nhóm kiểm thử hàm điền sẵn thông tin khách hàng vào form nhờ tư vấn (`quotePrefill`)
describe('quotePrefill', () => {
  // Dữ liệu tài khoản đang đăng nhập và địa chỉ giao hàng từ đơn gần nhất dùng chung cho các test
  const me = {
    id: 'u1',
    email: 'an@example.com',
    fullName: 'Nguyễn An',
    role: 'customer',
  };
  const address = {
    fullName: 'An giao hàng',
    phone: '0901234567',
    addressLine: '12 Lê Lợi',
    city: 'Đà Nẵng',
  };

  // Đầu vào: tài khoản có đủ họ tên + email và có địa chỉ từ đơn hàng gần nhất
  // Hành động: gọi `quotePrefill(me, address)`
  // Kết quả mong đợi: ưu tiên tên + email từ tài khoản, lấy số điện thoại và ghép địa chỉ + thành phố từ đơn hàng
  it('fills name and email from the account, phone and address from the last order', () => {
    expect(quotePrefill(me, address)).toEqual({
      customerName: 'Nguyễn An',
      email: 'an@example.com',
      phone: '0901234567',
      address: '12 Lê Lợi, Đà Nẵng',
    });
  });

  // Đầu vào: khách đã đăng nhập nhưng chưa từng đặt đơn nào (`address` là `null`)
  // Hành động: gọi `quotePrefill(me, null)`
  // Kết quả mong đợi: điền tên + email từ tài khoản, để trống chuỗi cho số điện thoại và địa chỉ
  it('leaves phone and address empty for a customer without orders', () => {
    expect(quotePrefill(me, null)).toEqual({
      customerName: 'Nguyễn An',
      email: 'an@example.com',
      phone: '',
      address: '',
    });
  });

  // Đầu vào: tài khoản chưa có họ tên (`null` hoặc toàn khoảng trắng)
  // Hành động: gọi `quotePrefill` khi có địa chỉ cũ và khi không có địa chỉ cũ
  // Kết quả mong đợi: lấy dự phòng tên người nhận từ đơn hàng gần nhất; nếu không có thì trả về chuỗi rỗng
  it('falls back to the name on the last order when the account has none', () => {
    expect(
      quotePrefill({ ...me, fullName: null }, address).customerName,
    ).toBe('An giao hàng');
    expect(
      quotePrefill({ ...me, fullName: '  ' }, null).customerName,
    ).toBe('');
  });

  // Đầu vào: địa chỉ đơn hàng gần nhất bị trống trường `city`
  // Hành động: gọi `quotePrefill`
  // Kết quả mong đợi: chỉ hiển thị `addressLine` mà không bị dư dấu phẩy ở cuối chuỗi
  it('does not add a comma when the order has no city', () => {
    expect(quotePrefill(me, { ...address, city: '' }).address).toBe(
      '12 Lê Lợi',
    );
  });
});

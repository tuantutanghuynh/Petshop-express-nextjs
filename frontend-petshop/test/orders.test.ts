// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test đơn vị cho các hàm tiện ích xử lý đơn hàng phía frontend (`lib/orders.ts`).
 *
 * Mục đích:
 * - Kiểm tra quy tắc xác thực form đặt hàng (địa chỉ giao hàng, số điện thoại, ghi chú).
 * - Đảm bảo cơ chế tạo khóa chống trùng lặp yêu cầu (idempotency key) hoạt động ổn định
 *   kể cả trên môi trường HTTP thường (nơi `crypto.randomUUID` không khả dụng).
 * - Kiểm tra định dạng mã đơn hàng an toàn (chống path traversal), cấu hình tài khoản
 *   ngân hàng, nhãn trạng thái hiển thị cho khách và bộ đếm thời gian còn lại để thanh toán.
 */

import { describe, expect, it } from 'vitest';
import {
  bankInfo,
  hoursLeft,
  isOrderCode,
  newIdempotencyKey,
  orderStatusLabel,
  validateCheckout,
} from '../lib/orders';

// Nhóm kiểm thử hàm kiểm tra hợp lệ dữ liệu form thanh toán (`validateCheckout`)
describe('validateCheckout', () => {
  // Dữ liệu địa chỉ hợp lệ làm mẫu chuẩn để tái sử dụng và ghi đè từng trường khi test lỗi
  const ok = {
    fullName: 'Nguyễn Thị Ánh',
    phone: '0901 234 567',
    addressLine: '12 Lê Lợi, P. Bến Nghé',
    city: 'TP. HCM',
    note: '',
  };

  // Đầu vào: địa chỉ tiếng Việt đầy đủ (cả dạng 0xxx có khoảng trắng và dạng +84)
  // Hành động: gọi `validateCheckout`
  // Kết quả mong đợi: trả về object rỗng (không có lỗi nào)
  it('accepts a complete Vietnamese address', () => {
    expect(validateCheckout(ok)).toEqual({});
    expect(validateCheckout({ ...ok, phone: '+84901234567' })).toEqual({});
  });

  // Đầu vào: tất cả 4 trường bắt buộc đều trống hoặc chỉ có khoảng trắng
  // Hành động: gọi `validateCheckout`
  // Kết quả mong đợi: trả về thông báo lỗi tương ứng cho đủ cả 4 trường mà backend yêu cầu
  it('names every missing field (the backend requires all four)', () => {
    expect(
      validateCheckout({
        fullName: ' ',
        phone: '',
        addressLine: '',
        city: '',
        note: '',
      }),
    ).toEqual({
      'shippingAddress.fullName': 'Nhập họ tên người nhận',
      'shippingAddress.phone': 'Nhập số điện thoại',
      'shippingAddress.addressLine': 'Nhập địa chỉ',
      'shippingAddress.city': 'Nhập tỉnh / thành phố',
    });
  });

  // Đầu vào: số điện thoại quá ngắn (5 chữ số) hoặc quá dài (14 chữ số)
  // Hành động: gọi `validateCheckout`
  // Kết quả mong đợi: báo lỗi số điện thoại không hợp lệ để tránh đơn vị giao hàng không gọi được
  it('rejects a phone number a courier cannot call', () => {
    expect(
      validateCheckout({ ...ok, phone: '12345' })['shippingAddress.phone'],
    ).toMatch(/không hợp lệ/);
    expect(
      validateCheckout({ ...ok, phone: '09012345678901' })['shippingAddress.phone'],
    ).toMatch(/không hợp lệ/);
  });

  // Đầu vào: ghi chú dài 501 ký tự (vượt giới hạn 500 ký tự của backend)
  // Hành động: gọi `validateCheckout`
  // Kết quả mong đợi: trả về lỗi ở trường `note` có nhắc đến giới hạn 500 ký tự
  it('caps the note at the backend limit of 500 characters', () => {
    expect(validateCheckout({ ...ok, note: 'a'.repeat(501) }).note).toMatch(/500/);
  });
});

// Nhóm kiểm thử hàm tạo idempotency key (`newIdempotencyKey`) dùng để tránh tạo trùng đơn hàng
describe('newIdempotencyKey', () => {
  // Đầu vào: môi trường không có `crypto.randomUUID` (ví dụ truy cập qua HTTP thường trong mạng LAN)
  // Hành động: tạm ẩn `crypto.randomUUID` rồi gọi `newIdempotencyKey()` hai lần
  // Kết quả mong đợi: vẫn sinh được chuỗi hợp lệ nhờ dự phòng `getRandomValues` và mỗi lần sinh khác nhau
  it('still makes a valid key where crypto.randomUUID is missing', () => {
    // Lưu lại hàm gốc và giả lập tình huống trình duyệt không hỗ trợ `crypto.randomUUID`
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
    });

    try {
      // Gọi hàm tạo khóa và kiểm tra định dạng hợp lệ theo quy tắc header của backend
      const a = newIdempotencyKey();
      expect(a).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
      // Đảm bảo lần gọi tiếp theo tạo ra một khóa mới khác khóa trước đó
      expect(newIdempotencyKey()).not.toBe(a);
    } finally {
      // Luôn khôi phục `crypto.randomUUID` về trạng thái ban đầu để không ảnh hưởng các test khác
      Object.defineProperty(crypto, 'randomUUID', {
        value: original,
        configurable: true,
      });
    }
  });

  // Đầu vào: môi trường chuẩn (có `crypto.randomUUID`)
  // Hành động: gọi `newIdempotencyKey()` hai lần liên tiếp
  // Kết quả mong đợi: chuỗi khớp định dạng header của backend (8-100 ký tự chữ/số/`_`/`-`) và không trùng nhau
  it('matches the backend header rule and differs every time', () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    expect(newIdempotencyKey()).not.toBe(a);
  });
});

// Nhóm kiểm thử hàm kiểm tra định dạng mã đơn hàng (`isOrderCode`) trước khi ghép vào URL API
describe('isOrderCode', () => {
  // Đầu vào: mã đơn hàng chuẩn và các chuỗi độc hại/không hợp lệ (rỗng, path traversal, có dấu `/`, quá dài)
  // Hành động: gọi `isOrderCode` cho từng trường hợp
  // Kết quả mong đợi: chỉ chấp nhận mã hợp lệ và từ chối mọi chuỗi có thể làm sai lệch đường dẫn API backend
  it('accepts order codes and nothing that could change the backend path', () => {
    expect(isOrderCode('NP-261016-K3F9A2')).toBe(true);
    for (const bad of ['', '../admin/list', 'a/b', 'x'.repeat(41)])
      expect(isOrderCode(bad)).toBe(false);
  });
});

// Nhóm kiểm thử hàm trích xuất thông tin chuyển khoản ngân hàng (`bankInfo`) từ cài đặt hệ thống
describe('bankInfo', () => {
  // Đầu vào: cài đặt đầy đủ 3 trường, thiếu trường, hoặc trường chỉ chứa khoảng trắng
  // Hành động: gọi `bankInfo`
  // Kết quả mong đợi: chỉ trả về object thông tin ngân hàng khi đủ cả 3 trường có nội dung; ngược lại trả về `null`
  it('is available only when all three bank settings are filled', () => {
    expect(
      bankInfo({
        bank_name: 'VCB',
        bank_account: '0123',
        bank_holder: 'NGUYEN VAN A',
      }),
    ).toEqual({
      name: 'VCB',
      account: '0123',
      holder: 'NGUYEN VAN A',
    });
    expect(bankInfo({ bank_name: 'VCB', bank_account: '0123' })).toBeNull();
    expect(
      bankInfo({ bank_name: ' ', bank_account: '0123', bank_holder: 'A' }),
    ).toBeNull();
  });
});

// Nhóm kiểm thử hàm ánh xạ cặp trạng thái đơn hàng + thanh toán sang nhãn tiếng Việt dễ hiểu cho khách
describe('orderStatusLabel', () => {
  // Đầu vào: các tổ hợp `orderStatus` và `paymentStatus` phổ biến trong vòng đời đơn hàng
  // Hành động: gọi `orderStatusLabel`
  // Kết quả mong đợi: trả về đúng nhãn tiếng Việt phản ánh trải nghiệm thực tế của khách hàng
  it('describes the order the way the customer experiences it', () => {
    expect(
      orderStatusLabel({ orderStatus: 'PENDING_PAYMENT', paymentStatus: 'PENDING' })
        .label,
    ).toBe('Chờ chuyển khoản');
    expect(
      orderStatusLabel({ orderStatus: 'CONFIRMED', paymentStatus: 'UNPAID' }).label,
    ).toBe('Đã xác nhận');
    expect(
      orderStatusLabel({ orderStatus: 'PROCESSING', paymentStatus: 'PAID' }).label,
    ).toBe('Đang giao');
    expect(
      orderStatusLabel({ orderStatus: 'COMPLETED', paymentStatus: 'PAID' }).label,
    ).toBe('Hoàn tất');
    expect(
      orderStatusLabel({ orderStatus: 'CANCELLED', paymentStatus: 'EXPIRED' }).label,
    ).toBe('Đã huỷ · chưa thanh toán');
    expect(
      orderStatusLabel({ orderStatus: 'CANCELLED', paymentStatus: 'PENDING' }).label,
    ).toBe('Đã huỷ');
  });
});

// Nhóm kiểm thử hàm tính số giờ còn lại trước hạn thanh toán (`hoursLeft`)
describe('hoursLeft', () => {
  // Đầu vào: mốc thời gian hiện tại cố định (`now`) cùng các hạn chót tương lai, quá khứ và `null`
  // Hành động: gọi `hoursLeft`
  // Kết quả mong đợi: làm tròn lên số giờ còn lại (23.5h -> 24, 10 phút -> 1), quá hạn trả về 0, không có hạn trả về `null`
  it('rounds up the time left to pay, never below zero', () => {
    const now = new Date('2026-10-18T00:00:00Z');
    expect(hoursLeft('2026-10-18T23:30:00Z', now)).toBe(24);
    expect(hoursLeft('2026-10-18T00:10:00Z', now)).toBe(1);
    expect(hoursLeft('2026-10-17T00:00:00Z', now)).toBe(0);
    expect(hoursLeft(null, now)).toBeNull();
  });
});

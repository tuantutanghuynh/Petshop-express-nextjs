// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';

// ============================================================================
// Kiểm thử tính năng tìm kiếm đơn hàng cho Admin (`GET /api/v1/orders/admin/list`).
// Theo spec 2026-10-21: khi khách gọi điện hỏi đơn, nhân viên cửa hàng có thể
// tìm nhanh theo mã đơn (không phân biệt hoa/thường), số điện thoại (cho phép
// có khoảng trắng/dấu chấm), hoặc tên/email tài khoản, đồng thời đảm bảo an toàn
// với ký tự wildcard SQL (`%`, `_`) và chặn các từ khóa tìm kiếm không hợp lệ.
// ============================================================================

/**
 * Helper chuẩn bị dữ liệu: tạo nhanh thương hiệu, sản phẩm, người dùng với tên
 * truyền vào, thêm hàng vào giỏ rồi đặt 1 đơn COD thành công (HTTP 201).
 */
async function placeOrder(fullName: string) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock: 10, price: 50_000 }],
  });
  const user = await createUser({ fullName });
  await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);

  const res = await call('post', '/api/v1/orders', { token: user.token }).send(
    orderBody('COD'),
  );
  expect(res.status).toBe(201);

  return res.body.data as { id: string; code: string };
}

// Nhóm kịch bản kiểm thử các trường hợp tìm kiếm đơn hàng phía Admin
describe('admin order search', () => {
  // Bối cảnh: có 1 đơn hàng của khách "Trần Thị Mai" (SĐT mặc định 0901234567).
  // Hành động: lần lượt tìm theo 6 ký tự cuối mã đơn (chữ thường), SĐT có khoảng
  // trắng, tên khách, từ khóa không tồn tại và kết hợp thêm bộ lọc trạng thái.
  // Kết quả: trả về đúng đơn khi khớp tiêu chí, trả về 0 khi không khớp hoặc
  // không thuộc tab trạng thái đang lọc.
  it('finds an order by code, phone or account name, and nothing else', async () => {
    // Chuẩn bị dữ liệu đơn hàng và tài khoản admin
    const order = await placeOrder('Trần Thị Mai');
    const admin = await createAdmin();

    // Helper gọi nhanh API tìm kiếm với từ khóa `q` và query mở rộng (nếu có)
    const search = (q: string, extra = '') =>
      call('get', `/api/v1/orders/admin/list?q=${encodeURIComponent(q)}${extra}`, {
        token: admin.token,
      });

    // Tìm theo phần cuối mã đơn (không phân biệt chữ hoa/thường)
    expect(
      (await search(order.code.toLowerCase().slice(-6))).body.data.map(
        (o: { id: string }) => o.id,
      ),
    ).toEqual([order.id]);

    // Tìm theo SĐT (validShipping mặc định có SĐT 0901234567) dù có dấu cách
    expect((await search('0901 234')).body.meta.total).toBe(1);

    // Tìm theo một phần tên khách hàng (không phân biệt hoa/thường)
    expect((await search('thị mai')).body.meta.total).toBe(1);

    // Từ khóa không khớp đơn nào → trả về 0
    expect((await search('khong-co-don-nay')).body.meta.total).toBe(0);

    // Kết hợp tìm kiếm với bộ lọc trạng thái đơn (tab CANCELLED) → không khớp nên trả về 0
    expect((await search('0901 234', '&orderStatus=CANCELLED')).body.meta.total).toBe(
      0,
    );
  });

  // Bối cảnh: đơn hàng được lưu với số điện thoại có sẵn khoảng trắng ('0912 345 678').
  // Hành động: admin tìm kiếm bằng nhiều kiểu nhập khác nhau (viết liền, có dấu cách,
  // có dấu chấm phân tách).
  // Kết quả: tất cả các cách gõ đều chuẩn hóa về chữ số và tìm thấy đúng 1 đơn hàng.
  it('finds a phone saved with spaces, whatever spacing the admin types', async () => {
    // Chuẩn bị sản phẩm, người dùng và giỏ hàng
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 10, price: 50_000 }],
    });
    const user = await createUser({ fullName: 'Khách Cách' });
    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);

    // Đặt đơn với số điện thoại giao hàng có chứa khoảng trắng
    const body = {
      ...orderBody('COD'),
      shippingAddress: {
        ...orderBody('COD').shippingAddress,
        phone: '0912 345 678',
      },
    };
    expect(
      (await call('post', '/api/v1/orders', { token: user.token }).send(body)).status,
    ).toBe(201);

    // Kiểm tra tìm kiếm bằng nhiều định dạng SĐT khác nhau
    const admin = await createAdmin();
    for (const q of ['0912345678', '0912 345', '345.678']) {
      expect(
        (
          await call('get', `/api/v1/orders/admin/list?q=${encodeURIComponent(q)}`, {
            token: admin.token,
          })
        ).body.meta.total,
        q,
      ).toBe(1);
    }
  });

  // Bối cảnh: trong DB có 1 đơn hàng hợp lệ.
  // Hành động: gửi từ khóa chứa ký tự wildcard SQL là `%%` (encode thành `%25%25`).
  // Kết quả: hệ thống xử lý `%` và `_` như ký tự thường (không khớp bừa tất cả đơn),
  // trả về 0 kết quả trong khi DB vẫn thực sự có 1 đơn hàng.
  it('treats % and _ literally', async () => {
    await placeOrder('Bình thường');
    const admin = await createAdmin();

    const res = await call('get', '/api/v1/orders/admin/list?q=%25%25', {
      token: admin.token,
    });

    expect(res.body.meta.total).toBe(0);
    expect(await prisma.order.count()).toBe(1);
  });
});

// Nhóm kịch bản kiểm thử validation của tham số tìm kiếm `q`.
// Lưu ý: bước validate chạy sau middleware `resolveBrand` (tầng router) cần truy vấn DB,
// nên bộ test này được đặt trong nhóm DB test thay vì unit test thuần.
describe('admin order search validation', () => {
  // Bối cảnh: thương hiệu và tài khoản admin đã sẵn sàng.
  // Hành động: gọi API tìm kiếm với tham số `q` không hợp lệ (quá ngắn, chỉ chứa
  // khoảng trắng, vượt quá 50 ký tự, hoặc truyền lặp tham số `q` nhiều lần).
  // Kết quả: từ chối bằng mã HTTP 422 và mã lỗi `VALIDATION_ERROR`.
  it.each([
    ['too short', 'q=a'],
    ['blank', 'q=%20%20%20'],
    ['too long', `q=${'a'.repeat(51)}`],
    ['repeated', 'q=ab&q=cd'],
  ])('refuses a %s term with 422', async (_label, query) => {
    await createBrand();
    const admin = await createAdmin();

    const res = await call('get', `/api/v1/orders/admin/list?${query}`, {
      token: admin.token,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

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
import { variantStock, countRows } from './helpers/db';
import { PRODUCT_STATUS } from '../../constants/product';

// =============================================================================================
// Bộ test các tình huống biên (edge cases) thực tế trong luồng đặt hàng và quản lý đơn hàng.
//
// Tại sao cần kiểm tra?
// Trong thực tế, giữa thời điểm khách bỏ hàng vào giỏ và thời điểm bấm thanh toán (hoặc khi
// admin xử lý đơn), dữ liệu sản phẩm và tồn kho có thể đã thay đổi:
// - Giá sản phẩm thay đổi (price drift) trước khi checkout.
// - Sản phẩm bị chuyển về nháp (DRAFT) hoặc biến thể bị xóa khi đang nằm trong giỏ.
// - Đơn chuyển khoản bị hủy, hàng đã bán hết cho khách khác, sau đó admin lỡ bấm xác nhận
//   thanh toán muộn cho đơn cũ -> tuyệt đối không được làm tồn kho âm.
// - Admin cố hủy một đơn hàng đã hoàn thành (COMPLETED).
// =============================================================================================

// Nhóm test kiểm tra các trường hợp biên và kẽ hở nghiệp vụ thực tế của luồng Order.
describe('Order edge cases & real-world gaps', () => {
  // Bối cảnh: User thêm 2 sản phẩm giá 50.000đ vào giỏ, nhưng trước khi checkout admin cập nhật giá lên 75.000đ.
  // Hành động: User gửi POST /api/v1/orders để đặt hàng COD.
  // Kết quả: Đơn hàng tạo thành công (201) và tính tiền theo giá mới nhất trong DB (75.000đ x 2 = 150.000đ).
  it('reflects price changes made before checkout (price drift)', async () => {
    // Chuẩn bị brand, sản phẩm giá ban đầu 50.000đ và user
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 10, price: 50_000 }],
    });
    const user = await createUser();

    // User thêm 2 sản phẩm vào giỏ lúc giá đang là 50.000đ
    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 2 }]);

    // Admin đổi giá biến thể lên 75.000đ trước khi user bấm đặt hàng
    await prisma.productVariant.update({
      where: { id: product.variants[0].id },
      data: { price: 75_000 },
    });

    // User tiến hành đặt hàng
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );

    // Kiểm tra đơn hàng lấy đúng đơn giá mới 75.000đ và tổng tiền 150.000đ
    expect(res.status).toBe(201);
    expect(res.body.data.subtotal).toBe(150_000);
    expect(res.body.data.grandTotal).toBe(150_000);
    expect(res.body.data.items[0].unitPrice).toBe(75_000);
    expect(res.body.data.items[0].lineTotal).toBe(150_000);
  });

  // Bối cảnh: User đã thêm sản phẩm vào giỏ, sau đó admin ẩn sản phẩm bằng cách chuyển trạng thái sang DRAFT.
  // Hành động: User gửi POST /api/v1/orders để đặt hàng.
  // Kết quả: Bị từ chối với 409 PRODUCT_UNAVAILABLE, không có đơn nào được tạo và tồn kho vẫn giữ nguyên 10.
  it('refuses checkout with 409 PRODUCT_UNAVAILABLE if product becomes draft while in cart', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 10, price: 40_000 }],
    });
    const user = await createUser();

    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);

    // Admin chuyển trạng thái sản phẩm sang bản nháp (DRAFT)
    await prisma.product.update({
      where: { id: product.id },
      data: { status: PRODUCT_STATUS.DRAFT },
    });

    // Gọi API đặt hàng -> phải bị chặn
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_UNAVAILABLE');

    // Đảm bảo không tạo đơn rác và tồn kho không bị trừ
    expect(await countRows('Order')).toBe(0);
    expect((await variantStock(product.variants[0].id)).stock).toBe(10);
  });

  // Bối cảnh: User có 1 biến thể sản phẩm trong giỏ, sau đó admin xóa hẳn biến thể này khỏi DB.
  // Hành động: User gọi POST /api/v1/orders.
  // Kết quả: Do Postgres tự động cascade xóa dòng CartItem tương ứng, API trả về sạch sẽ 422 CART_EMPTY (không lỗi 500).
  it('handles variant deletion while in cart cleanly (cascade deletes cart line -> CART_EMPTY 422)', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 10, price: 40_000 }],
    });
    const user = await createUser();

    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);

    // Admin xóa biến thể (ràng buộc khóa ngoại ON DELETE CASCADE sẽ tự xóa CartItem)
    await prisma.productVariant.delete({ where: { id: product.variants[0].id } });

    // User checkout lúc này giỏ hàng đã trống -> báo 422 CART_EMPTY
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CART_EMPTY');
  });

  // Bối cảnh:
  //   1. Sản phẩm chỉ còn 2 chiếc. Khách 1 đặt BANK_TRANSFER 2 chiếc -> giữ chỗ (reserved = 2).
  //   2. Đơn của Khách 1 bị hủy -> nhả giữ chỗ (reserved = 0).
  //   3. Khách 2 nhanh tay mua hết 2 chiếc bằng COD -> tồn kho thực về 0.
  // Hành động: Admin bấm nhầm confirm-payment muộn cho đơn đã hủy của Khách 1.
  // Kết quả: Bị chặn với 409 INVALID_STATE_TRANSITION và tồn kho vẫn giữ ở 0 (không bị trừ thành số âm).
  it('cannot confirm payment on a cancelled order after stock was sold to someone else', async () => {
    // Chuẩn bị admin và sản phẩm có đúng 2 đơn vị tồn kho
    const admin = await createAdmin();
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 2, price: 30_000 }],
    });

    // Khách 1 đặt đơn chuyển khoản 2 chiếc -> reserved tăng lên 2
    const buyer1 = await createUser();
    await fillCart(buyer1.id, [{ variantId: product.variants[0].id, quantity: 2 }]);
    const order1 = (
      await call('post', '/api/v1/orders', { token: buyer1.token }).send(
        orderBody('BANK_TRANSFER'),
      )
    ).body.data;

    // Kiểm tra đơn 1 đã giữ chỗ đủ 2 sản phẩm
    expect(await variantStock(product.variants[0].id)).toEqual({
      stock: 2,
      reserved: 2,
    });

    // Đơn 1 bị hủy (bởi admin hoặc worker dọn đơn hết hạn) -> nhả toàn bộ giữ chỗ
    await call('patch', `/api/v1/orders/admin/${order1.id}/cancel`, {
      token: admin.token,
    });
    expect(await variantStock(product.variants[0].id)).toEqual({
      stock: 2,
      reserved: 0,
    });

    // Khách 2 mua hết 2 sản phẩm còn lại bằng COD -> tồn kho giảm về 0
    const buyer2 = await createUser();
    await fillCart(buyer2.id, [{ variantId: product.variants[0].id, quantity: 2 }]);
    const order2 = await call('post', '/api/v1/orders', { token: buyer2.token }).send(
      orderBody('COD'),
    );
    expect(order2.status).toBe(201);
    expect(await variantStock(product.variants[0].id)).toEqual({
      stock: 0,
      reserved: 0,
    });

    // Admin cố xác nhận thanh toán muộn cho đơn 1 đã bị hủy -> phải trả về 409
    const lateConfirm = await call(
      'patch',
      `/api/v1/orders/admin/${order1.id}/confirm-payment`,
      { token: admin.token },
    );
    expect(lateConfirm.status).toBe(409);
    expect(lateConfirm.body.error.code).toBe('INVALID_STATE_TRANSITION');

    // Đảm bảo tồn kho không bị trừ tiếp xuống số âm
    expect(await variantStock(product.variants[0].id)).toEqual({
      stock: 0,
      reserved: 0,
    });
  });

  // Bối cảnh: Đơn COD đã đi qua toàn bộ quy trình xử lý từ CONFIRMED -> PROCESSING -> COMPLETED qua API admin.
  // Hành động: Admin gọi API hủy đơn (cancel) cho đơn đã hoàn thành này.
  // Kết quả: Bị từ chối với 409 INVALID_STATE_TRANSITION vì COMPLETED là trạng thái cuối cùng.
  it('refuses to cancel an order that has already been COMPLETED (terminal state)', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 5, price: 50_000 }],
    });
    const user = await createUser();

    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);
    const order = (
      await call('post', '/api/v1/orders', { token: user.token }).send(
        orderBody('COD'),
      )
    ).body.data;

    // Chuyển trạng thái đơn hàng lần lượt sang PROCESSING rồi COMPLETED
    await call('patch', `/api/v1/orders/admin/${order.id}/status`, {
      token: admin.token,
    }).send({ status: 'PROCESSING' });
    await call('patch', `/api/v1/orders/admin/${order.id}/status`, {
      token: admin.token,
    }).send({ status: 'COMPLETED' });

    // Thử hủy đơn đã COMPLETED -> phải bị chặn
    const cancelRes = await call(
      'patch',
      `/api/v1/orders/admin/${order.id}/cancel`,
      { token: admin.token },
    );
    expect(cancelRes.status).toBe(409);
    expect(cancelRes.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });
});

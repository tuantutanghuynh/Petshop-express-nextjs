// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra tính toàn vẹn dữ liệu (data integrity) cho đơn hàng và tồn kho ở tầng DB.
 *
 * File này kiểm chứng hệ thống vẫn giữ đúng trạng thái đơn hàng, giỏ hàng và số lượng tồn kho
 * (stock / reserved) trước các tình huống lỗi và tranh chấp thực tế (audit 2026-12-13, wave 3:
 * T-2, T-3, T-4, T-9):
 * - Worker giải phóng đơn hết hạn gặp 1 dòng lỗi không làm tắc các đơn khác.
 * - Thêm sản phẩm vào giỏ cùng lúc với thanh toán không làm mất số lượng, và tôn trọng giới hạn giỏ.
 * - Không cho xóa sản phẩm/biến thể đang có đơn giữ hàng, tránh race condition và deadlock khi xóa.
 * - Trạng thái thanh toán và hoàn tiền khi hủy đơn (COD, chuyển khoản chưa/đã thanh toán) đúng nghiệp vụ.
 * - Xác nhận/hủy đơn nhiều sản phẩm khóa dòng tồn kho đúng thứ tự như lúc tạo đơn để tránh deadlock.
 * - Tự động thử sinh lại mã đơn hàng khi bị trùng mã ngẫu nhiên.
 * - Chuyển đổi lỗi xung đột DB (deadlock, serialization failure, timeout) thành HTTP 503 TRY_AGAIN.
 */

import crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../services/prisma';
import { releaseExpiredOrders } from '../../workers/releaseExpiredOrders';
import { isBlocked, runConcurrently } from './helpers/concurrency';
import { countRows, orderRow, pool, variantStock, withTrigger } from './helpers/db';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { call, LEAK } from './helpers/http';

// Sau mỗi test, khôi phục toàn bộ mock/spy (ví dụ spy trên crypto.randomInt) để không ảnh hưởng test sau.
afterEach(() => vi.restoreAllMocks());

// Helper tạo độ trễ tính bằng mili-giây, dùng để căn thời điểm cho các kịch bản kiểm tra tranh chấp (race).
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Helper tạo nhanh 1 sản phẩm thuộc brand mới kèm danh sách biến thể có sẵn tồn kho.
const stockedProduct = async (
  variants: { stock?: number; price?: number }[] = [{ stock: 10 }],
) => createProduct((await createBrand()).child.id, { variants });

// Helper tạo user mới, thêm các dòng sản phẩm vào giỏ hàng rồi gọi API đặt đơn thật.
async function order(
  method: 'COD' | 'BANK_TRANSFER',
  lines: { variantId: string; quantity: number }[],
) {
  const user = await createUser();
  await fillCart(user.id, lines);
  const res = await call('post', '/api/v1/orders', { token: user.token }).send(
    orderBody(method),
  );
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string, user };
}

// Helper đẩy thời điểm hết hạn (expiresAt) của một đơn về quá khứ để giả lập đơn đã quá hạn thanh toán.
const expire = (id: string, minutesAgo: number) =>
  prisma.order.update({
    where: { id },
    data: { expiresAt: new Date(Date.now() - minutesAgo * 60_000) },
  });

// Helper tạo tài khoản admin và lấy JWT token.
const admin = async () => (await createAdmin()).token;

// Helper gọi API admin chuyển trạng thái đơn hàng (cancel, confirm-payment, refunded...).
const move = (token: string, id: string, action: string, brand?: string) =>
  call('patch', `/api/v1/orders/admin/${id}/${action}`, { token, brand });

// Nhóm test kiểm tra worker releaseExpiredOrders khi giải phóng các đơn chuyển khoản quá hạn.
describe('expired orders', () => {
  // Bối cảnh: Có 3 đơn chuyển khoản cùng quá hạn (mỗi đơn giữ 2 sản phẩm), trong đó đơn cũ nhất bị lỗi DB khi UPDATE.
  // Hành động: Cài PostgreSQL trigger ném lỗi riêng cho đơn cũ nhất rồi chạy worker releaseExpiredOrders().
  // Kết quả mong đợi: 2 đơn hợp lệ vẫn được hủy và trả tồn kho; đơn lỗi giữ nguyên trạng thái và sẽ được xử lý ở lần chạy sau khi lỗi hết.
  it('one order that cannot be released does not keep the others from giving their stock back', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm tồn kho 10 và đặt 3 đơn chuyển khoản (tổng reserved = 6).
    const p = await stockedProduct();
    const line = [{ variantId: p.variants[0].id, quantity: 2 }];
    const [bad, good, alsoGood] = [
      await order('BANK_TRANSFER', line),
      await order('BANK_TRANSFER', line),
      await order('BANK_TRANSFER', line),
    ];

    // Cho cả 3 đơn hết hạn; đơn "bad" hết hạn sớm nhất nên worker sẽ xử lý nó đầu tiên.
    await expire(bad.id, 30);
    await expire(good.id, 20);
    await expire(alsoGood.id, 10);

    // Gắn trigger tạm lên bảng Order: cố tình ném exception nếu câu UPDATE chạm đúng đơn "bad".
    // Nhờ mỗi đơn được xử lý trong transaction riêng, lỗi ở đơn đầu không làm rollback các đơn sau.
    const released = await withTrigger(
      'Order',
      'UPDATE',
      `IF NEW.id = '${bad.id}' THEN RAISE EXCEPTION 'broken row'; END IF`,
      () => releaseExpiredOrders(),
    );

    // Kiểm tra kết quả lần chạy 1: 2 đơn bình thường bị hủy, đơn lỗi vẫn PENDING_PAYMENT và chỉ còn giữ 2 cái.
    expect(released).toBe(2);
    expect((await orderRow(good.id)).orderStatus).toBe('CANCELLED');
    expect((await orderRow(alsoGood.id)).orderStatus).toBe('CANCELLED');
    expect((await orderRow(bad.id)).orderStatus).toBe('PENDING_PAYMENT');
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 10, reserved: 2 });

    // Khi trigger lỗi đã gỡ bỏ, chạy worker lần nữa phải nhặt lại đúng đơn còn sót và trả hết tồn kho về reserved = 0.
    expect(await releaseExpiredOrders()).toBe(1);
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 10, reserved: 0 });
  });
});

// Nhóm test kiểm tra tính toàn vẹn của giỏ hàng khi vừa thêm hàng vừa checkout hoặc khi giỏ chạm giới hạn.
describe('adding to the cart while the same cart is checked out', () => {
  // Bối cảnh: Giỏ hàng đang có 1 sản phẩm; user gửi API thêm 2 sản phẩm nữa đúng lúc transaction checkout diễn ra.
  // Hành động: Dùng trigger pg_sleep(0.4) làm chậm INSERT vào CartItem, đồng thời chạy transaction khóa Cart (FOR UPDATE), đọc và xóa CartItem giống createOrder.
  // Kết quả mong đợi: API thêm giỏ thành công (201), tổng số lượng đã được checkout + còn lại trong giỏ luôn đúng bằng 3 (không bị mất hàng).
  it('the added units are either ordered or still in the cart, never lost', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm và giỏ hàng có sẵn 1 sản phẩm.
    const p = await stockedProduct();
    const user = await createUser();
    const cart = await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    // Gắn trigger làm chậm thao tác INSERT vào CartItem 0.4 giây để mô phỏng khoảng hở thời gian giữa ghi Cart và ghi CartItem.
    const { add, ordered } = await withTrigger(
      'CartItem',
      'INSERT',
      'PERFORM pg_sleep(0.4)',
      async () => {
        // Gửi request thêm 2 sản phẩm vào giỏ nhưng chưa await ngay để chạy song song với checkout.
        const adding = call('post', '/api/v1/cart/items', { token: user.token })
          .send({ variantId: p.variants[0].id, quantity: 2 })
          .then((r) => r);

        // Đợi 150ms để request thêm giỏ chắc chắn đang nằm trong giai đoạn ghi DB.
        await pause(150);

        // Mô phỏng đúng trình tự của createOrder: khóa dòng Cart bằng FOR UPDATE, đọc các dòng CartItem rồi xóa sạch giỏ.
        const checkout = await pool.connect();
        try {
          await checkout.query('BEGIN');
          await checkout.query('SELECT id FROM "Cart" WHERE id = $1 FOR UPDATE', [cart.id]);
          const { rows } = await checkout.query<{ quantity: number }>(
            'SELECT quantity FROM "CartItem" WHERE "cartId" = $1',
            [cart.id],
          );
          const addResult = await adding;
          await checkout.query('DELETE FROM "CartItem" WHERE "cartId" = $1', [cart.id]);
          await checkout.query('COMMIT');
          return {
            add: addResult,
            ordered: rows.reduce((s, r) => s + r.quantity, 0),
          };
        } finally {
          await checkout.query('ROLLBACK');
          checkout.release();
        }
      },
    );

    // Kiểm tra kết quả: dù 2 sản phẩm mới vào đơn hay ở lại giỏ, tổng (đã đặt + còn trong giỏ) phải đúng 1 + 2 = 3.
    expect(add.status).toBe(201);
    const left = (await prisma.cartItem.findMany({ where: { cartId: cart.id } })).reduce(
      (s, i) => s + i.quantity,
      0,
    );
    expect(ordered + left).toBe(3);
  });

  // Bối cảnh: Giỏ hàng đã chứa đúng 50 biến thể sản phẩm khác nhau (mức tối đa cho phép).
  // Hành động: Thử thêm biến thể thứ 51 (mới hoàn toàn), sau đó thử cộng thêm số lượng cho biến thể thứ 1 đã có sẵn trong giỏ.
  // Kết quả mong đợi: Thêm biến thể thứ 51 bị từ chối với 409 CART_FULL (số dòng giữ nguyên 50); tăng số lượng biến thể đã có vẫn thành công (quantity = 2).
  it('holds at most 50 different products, and a product already inside can still be increased', async () => {
    // Chuẩn bị dữ liệu: tạo 1 sản phẩm có 51 biến thể và nhét sẵn 50 biến thể đầu vào giỏ.
    const p = await stockedProduct(Array.from({ length: 51 }, () => ({ stock: 5 })));
    const user = await createUser();
    await fillCart(
      user.id,
      p.variants.slice(0, 50).map((v) => ({ variantId: v.id, quantity: 1 })),
    );
    const add = (variantId: string) =>
      call('post', '/api/v1/cart/items', { token: user.token }).send({
        variantId,
        quantity: 1,
      });

    // Thêm biến thể thứ 51: phải báo lỗi giỏ đầy và không phát sinh thêm dòng CartItem nào.
    const refused = await add(p.variants[50].id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('CART_FULL');
    expect(await countRows('CartItem')).toBe(50);

    // Tăng số lượng biến thể đầu tiên (đã tồn tại trong giỏ): vẫn được phép và số lượng tăng lên 2.
    expect((await add(p.variants[0].id)).body.data).toMatchObject({ quantity: 2 });
  });
});

// Nhóm test kiểm tra bảo vệ sản phẩm/biến thể đang có đơn chờ thanh toán khỏi bị admin xóa nhầm hoặc lỗi race/deadlock.
describe('deleting what customers are still paying for', () => {
  // Bối cảnh: Sản phẩm có 2 biến thể; biến thể 0 đang bị giữ hàng bởi 1 đơn BANK_TRANSFER chờ thanh toán, biến thể 1 thì không.
  // Hành động: Admin thử xóa biến thể 0 và xóa cả sản phẩm -> xóa biến thể 1 -> hủy đơn -> xóa lại sản phẩm.
  // Kết quả mong đợi: Chặn xóa biến thể 0 và sản phẩm (409 VARIANT_HAS_PENDING_ORDERS), cho phép xóa biến thể 1, và cho xóa sản phẩm sau khi đơn bị hủy.
  it('refuses to delete a variant or its product while units are held, and allows it afterwards', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm 2 biến thể và đặt đơn chuyển khoản giữ hàng ở biến thể 0.
    const p = await stockedProduct([{ stock: 5 }, { stock: 5 }]);
    const token = await admin();
    const held = await order('BANK_TRANSFER', [{ variantId: p.variants[0].id, quantity: 1 }]);

    // Thử xóa trực tiếp biến thể đang giữ hàng và xóa cả sản phẩm cha: cả hai đều phải bị từ chối.
    for (const url of [
      `/api/v1/products/variants/${p.variants[0].id}`,
      `/api/v1/products/${p.id}`,
    ]) {
      const res = await call('delete', url, { token });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('VARIANT_HAS_PENDING_ORDERS');
    }

    // Xác nhận chưa biến thể nào bị xóa và không có OrderItem nào bị mồ côi (variantId = NULL).
    expect(await countRows('ProductVariant')).toBe(2);
    expect(await countRows('OrderItem', '"variantId" IS NULL')).toBe(0);

    // Biến thể thứ 2 không có đơn nào giữ hàng nên vẫn xóa được bình thường.
    expect(
      (await call('delete', `/api/v1/products/variants/${p.variants[1].id}`, { token })).status,
    ).toBe(200);

    // Sau khi hủy đơn đang giữ hàng, tồn kho được giải phóng nên admin có thể xóa sản phẩm thành công.
    await move(token, held.id, 'cancel');
    expect((await call('delete', `/api/v1/products/${p.id}`, { token })).status).toBe(200);
  });

  // Bối cảnh: Khách hàng bấm đặt đơn đúng cùng lúc admin bấm xóa sản phẩm (lặp lại 15 vòng để kích hoạt race condition).
  // Hành động: Chạy song song API POST /orders và DELETE /products/:id bằng Promise.all.
  // Kết quả mong đợi: Cả hai API chỉ trả mã hợp lệ (xóa: 200 hoặc 409; mua: 201, 409 hoặc 422) và tuyệt đối không để lại OrderItem nào có variantId bị NULL.
  it('a checkout racing the deletion never leaves an open order for a product that is gone', async () => {
    const token = await admin();

    // Lặp 15 lần để tăng xác suất hai request đụng nhau ngay trong DB transaction.
    for (let i = 0; i < 15; i++) {
      const p = await stockedProduct([{ stock: 5 }]);
      const user = await createUser();
      await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

      // Bắn đồng thời request đặt đơn và request xóa sản phẩm.
      const [buy, del] = await Promise.all([
        call('post', '/api/v1/orders', { token: user.token }).send(orderBody('BANK_TRANSFER')),
        call('delete', `/api/v1/products/${p.id}`, { token }),
      ]);

      // Chỉ một bên thắng hợp lệ hoặc trả về lỗi xung đột/không khả dụng có kiểm soát (không 500).
      expect([200, 409]).toContain(del.status);
      expect([201, 409, 422]).toContain(buy.status);
    }

    // Quan trọng nhất: không tồn tại bất kỳ dòng đơn hàng nào trỏ tới biến thể đã bị xóa (variantId IS NULL).
    expect(await countRows('OrderItem', '"variantId" IS NULL')).toBe(0);
  });

  // Bối cảnh: Một transaction khác đang giữ khóa FOR UPDATE trên bảng Product.
  // Hành động: Gọi API DELETE sản phẩm rồi thử khóa biến thể con bằng FOR UPDATE NOWAIT trong transaction kia.
  // Kết quả mong đợi: API xóa phải bị chặn chờ khóa Product trước (chưa hề khóa ProductVariant), nên NOWAIT trên biến thể thành công ngay (tránh deadlock).
  it('locks the product before its variants, like every other catalogue write', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm và mở 1 kết nối DB độc lập để giữ khóa Product.
    const p = await stockedProduct([{ stock: 5 }]);
    const token = await admin();
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      // Khóa dòng Product trước.
      await other.query('SELECT 1 FROM "Product" WHERE id = $1 FOR UPDATE', [p.id]);

      // Gọi API xóa sản phẩm: nó phải bị chặn ngay tại khóa Product.
      const deleting = call('delete', `/api/v1/products/${p.id}`, { token }).then((r) => r);
      expect(await isBlocked(deleting)).toBe(true);

      // Nếu API xóa đã khóa ProductVariant trước khi khóa Product thì câu NOWAIT bên dưới sẽ lỗi/deadlock ngay.
      // Việc câu lệnh này chạy qua chứng minh thứ tự khóa chuẩn là Product -> ProductVariant.
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE NOWAIT', [
        p.variants[0].id,
      ]);
      await other.query('COMMIT');

      // Sau khi nhả khóa, API xóa tiếp tục chạy và hoàn tất với 200.
      expect((await deleting).status).toBe(200);
    } finally {
      // Nếu test fail giữa chừng thì ROLLBACK để nhả khóa; nếu đã COMMIT thì ROLLBACK là no-op vô hại.
      await other.query('ROLLBACK');
      other.release();
    }
  });
});

// Nhóm test kiểm tra chuyển đổi trạng thái thanh toán (paymentStatus) và quy trình hoàn tiền khi hủy đơn.
describe('payment status of a cancelled order', () => {
  // Helper tạo 1 dòng sản phẩm mới để mỗi test case dùng dữ liệu độc lập.
  const line = async () => [{ variantId: (await stockedProduct()).variants[0].id, quantity: 1 }];

  // Bối cảnh: Có 1 đơn chuyển khoản chưa trả tiền và 1 đơn COD chưa trả tiền.
  // Hành động: Admin hủy lần lượt cả 2 đơn.
  // Kết quả mong đợi: Đơn chuyển khoản có paymentStatus = EXPIRED, còn đơn COD giữ nguyên paymentStatus = UNPAID.
  it('an unpaid transfer becomes EXPIRED, an unpaid COD order stays UNPAID', async () => {
    const token = await admin();

    // Hủy đơn chuyển khoản chưa thanh toán -> trạng thái thanh toán chuyển thành EXPIRED.
    const transfer = await order('BANK_TRANSFER', await line());
    expect((await move(token, transfer.id, 'cancel')).body.data).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'EXPIRED',
    });

    // Hủy đơn COD chưa thanh toán -> trạng thái thanh toán vẫn là UNPAID.
    const cod = await order('COD', await line());
    expect((await move(token, cod.id, 'cancel')).body.data).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'UNPAID',
    });
  });

  // Bối cảnh: Đơn chuyển khoản đi qua các bước chưa trả -> đã xác nhận thanh toán -> bị hủy (chờ hoàn tiền).
  // Hành động: Thử đánh dấu hoàn tiền ở các thời điểm chưa hợp lệ, sau đó bắn 5 request đánh dấu hoàn tiền đồng thời.
  // Kết quả mong đợi: Chặn hoàn tiền khi chưa trả hoặc chưa hủy (409); khi hủy đơn đã trả thì sang REFUND_PENDING; trong 5 request đồng thời chỉ đúng 1 cái thành công (200) và 4 cái bị 409.
  it('a paid transfer waits for its refund, which is marked done exactly once', async () => {
    const token = await admin();
    const paid = await order('BANK_TRANSFER', await line());

    // Đơn mới tạo chưa thanh toán: không có gì để hoàn tiền -> 409.
    expect((await move(token, paid.id, 'refunded')).status).toBe(409);

    // Đã xác nhận thanh toán nhưng đơn chưa hủy: chưa đủ điều kiện hoàn tiền -> 409.
    await move(token, paid.id, 'confirm-payment');
    expect((await move(token, paid.id, 'refunded')).status).toBe(409);

    // Hủy đơn đã thanh toán: chuyển sang CANCELLED + REFUND_PENDING và vẫn giữ nguyên mốc paidAt.
    const cancelled = await move(token, paid.id, 'cancel');
    expect(cancelled.body.data).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'REFUND_PENDING',
    });
    expect(cancelled.body.data.paidAt).not.toBeNull();

    // Bắn 5 request đánh dấu đã hoàn tiền cùng lúc để kiểm tra chống double-refund:
    // đúng 1 request trả 200, 4 request còn lại phải bị chặn bằng 409.
    const { ok } = await runConcurrently(5, () => move(token, paid.id, 'refunded'));
    expect(ok.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await orderRow(paid.id)).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'REFUNDED',
    });
  });

  // Bối cảnh: Đơn đã thanh toán và bị hủy (đang ở trạng thái REFUND_PENDING) thuộc storefront mặc định; có thêm 1 storefront khác là "gomsu".
  // Hành động: Khách hàng thường thử gọi API refunded; sau đó admin gọi API refunded nhưng gửi nhầm header brand là "gomsu".
  // Kết quả mong đợi: Khách bị chặn 403, admin sai brand bị trả 404, trạng thái đơn vẫn giữ nguyên REFUND_PENDING.
  it('only the shop admin may mark a refund, and only for this storefront', async () => {
    const token = await admin();
    const paid = await order('BANK_TRANSFER', await line());
    await move(token, paid.id, 'confirm-payment');
    await move(token, paid.id, 'cancel');

    // Tạo thêm một brand/storefront khác để kiểm tra cách ly dữ liệu đa cửa hàng (tenant isolation).
    await createBrand('gomsu');

    // User thường không có quyền admin -> 403 Forbidden.
    expect((await move(paid.user.token, paid.id, 'refunded')).status).toBe(403);
    // Admin gọi qua ngữ cảnh brand khác không nhìn thấy đơn này -> 404 Not Found.
    expect((await move(token, paid.id, 'refunded', 'gomsu')).status).toBe(404);
    // Trạng thái thanh toán không bị thay đổi.
    expect((await orderRow(paid.id)).paymentStatus).toBe('REFUND_PENDING');
  });
});

// Nhóm test kiểm tra thứ tự khóa dòng tồn kho (ProductVariant) khi xác nhận/hủy đơn gồm nhiều sản phẩm.
describe('confirming and cancelling orders of several products', () => {
  // Bối cảnh: Đơn hàng có 3 biến thể, các dòng OrderItem được cố tình lưu trong DB theo thứ tự ngược lại với thứ tự variantId tăng dần.
  // Hành động: Giữ khóa FOR UPDATE trên biến thể có id nhỏ nhất (sorted[0]), gọi API confirm-payment rồi thử khóa biến thể lớn nhất (sorted[2]) bằng NOWAIT.
  // Kết quả mong đợi: API confirm-payment phải bị chặn ở sorted[0] trước khi đụng tới sorted[2], chứng minh nó luôn sắp xếp khóa theo thứ tự tăng dần giống checkout để chống deadlock.
  it('takes the stock rows in the same order as checkout', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm 3 biến thể và đặt 1 đơn chuyển khoản mua cả 3 biến thể.
    const p = await stockedProduct([{ stock: 9 }, { stock: 9 }, { stock: 9 }]);
    const token = await admin();
    const placed = await order(
      'BANK_TRANSFER',
      p.variants.map((v) => ({ variantId: v.id, quantity: 1 })),
    );

    // Xóa và chèn lại các dòng OrderItem theo thứ tự variantId GIẢM DẦN (ngược với thứ tự khóa của checkout)
    // để đảm bảo backend phải chủ động sort chứ không ăn may nhờ thứ tự lưu sẵn trong DB.
    const sorted = p.variants.map((v) => v.id).sort((a, b) => (a < b ? -1 : 1));
    const items = await prisma.orderItem.findMany({ where: { orderId: placed.id } });
    await prisma.orderItem.deleteMany({ where: { orderId: placed.id } });
    for (const id of [...sorted].reverse()) {
      const { id: _old, ...item } = items.find((i) => i.variantId === id)!;
      await prisma.orderItem.create({ data: item });
    }

    const other = await pool.connect();
    try {
      // Giữ khóa trên biến thể nhỏ nhất (sorted[0]): confirm-payment phải đứng chờ ở đây trước khi khóa bất kỳ biến thể nào khác.
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE', [sorted[0]]);

      const confirming = move(token, placed.id, 'confirm-payment').then((r) => r);
      expect(await isBlocked(confirming)).toBe(true);

      // Thử khóa ngay biến thể lớn nhất (sorted[2]) với NOWAIT:
      // nếu confirm-payment đã khóa theo thứ tự DB (từ sorted[2] về sorted[0]) thì câu này sẽ lỗi ngay.
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE NOWAIT', [
        sorted[2],
      ]);
      await other.query('COMMIT');

      // Khi nhả khóa sorted[0], confirm-payment hoàn tất bình thường.
      expect((await confirming).status).toBe(200);
    } finally {
      // Nhả khóa nếu test lỗi giữa chừng (sau COMMIT thì ROLLBACK không làm gì).
      await other.query('ROLLBACK');
      other.release();
    }
  });
});

// Nhóm test kiểm tra cơ chế sinh mã đơn hàng duy nhất (order code) khi xảy ra trùng lặp ngẫu nhiên.
describe('order codes', () => {
  // Bối cảnh: Mock crypto.randomInt lần lượt trả về [7, 7, 8] để ép đơn thứ 2 bị trùng mã với đơn thứ 1 ngay lần thử đầu.
  // Hành động: Đặt liên tiếp 2 đơn hàng COD cho cùng một sản phẩm (tồn kho ban đầu 10).
  // Kết quả mong đợi: Đơn 1 nhận mã kết thúc 000007, đơn 2 tự thử lại và nhận mã kết thúc 000008, tồn kho trừ đúng 2 (còn 8, không trừ đúp khi retry).
  it('tries another code when the first one is already taken', async () => {
    const p = await stockedProduct();
    const line = [{ variantId: p.variants[0].id, quantity: 1 }];

    // Giữ lại hàm randomInt thật làm fallback sau khi dùng hết mảng codes giả lập.
    const real = crypto.randomInt.bind(crypto) as (min: number, max: number) => number;
    // Lần 1 (đơn a) -> 7; lần 2 (đơn b bị trùng unique constraint) -> 7; lần 3 (đơn b retry) -> 8.
    const codes = [7, 7, 8];
    vi.spyOn(crypto, 'randomInt').mockImplementation(((min: number, max: number) =>
      codes.shift() ?? real(min, max)) as typeof crypto.randomInt);

    // Đặt 2 đơn liên tiếp và kiểm tra mã đơn + tồn kho sau khi retry.
    const [a, b] = [await order('COD', line), await order('COD', line)];
    expect((await orderRow(a.id)).code).toMatch(/^NP-\d{6}-000007$/);
    expect((await orderRow(b.id)).code).toMatch(/^NP-\d{6}-000008$/);
    // Đảm bảo retry tạo mã không làm trừ tồn kho lặp lại (10 - 1 - 1 = 8).
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 8, reserved: 0 });
  });
});

// Nhóm test kiểm tra cách API xử lý các mã lỗi xung đột transaction từ PostgreSQL.
describe('database conflicts', () => {
  // Bối cảnh: Giỏ hàng có sẵn 1 sản phẩm; DB trả về lần lượt các SQLSTATE xung đột: 40P01 (deadlock), 40001 (serialization failure), 57014 (statement timeout/cancel).
  // Hành động: Gắn trigger trên ProductVariant ném từng mã lỗi PostgreSQL khi UPDATE trong lúc gọi API đặt đơn COD.
  // Kết quả mong đợi: API trả về HTTP 503 với mã lỗi TRY_AGAIN (không trả 500, không rò rỉ chi tiết nội bộ DB), và giỏ hàng vẫn còn nguyên 1 sản phẩm để khách thử lại.
  it('a deadlock is answered 503 "try again", not 500', async () => {
    const p = await stockedProduct();
    const user = await createUser();
    await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    // Kiểm tra lần lượt 3 mã lỗi PostgreSQL có thể thử lại (retryable):
    // 40P01 = deadlock_detected, 40001 = serialization_failure, 57014 = query_canceled.
    for (const state of ['40P01', '40001', '57014']) {
      const res = await withTrigger(
        'ProductVariant',
        'UPDATE',
        `RAISE EXCEPTION 'conflict' USING ERRCODE = '${state}'`,
        () => call('post', '/api/v1/orders', { token: user.token }).send(orderBody('COD')),
      );

      // Xác nhận trả về 503 TRY_AGAIN và response không lộ thông tin nhạy cảm/lỗi SQL (LEAK).
      expect([state, res.status, res.body.error.code]).toEqual([state, 503, 'TRY_AGAIN']);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    }

    // Transaction bị rollback sạch nên sản phẩm vẫn nằm yên trong giỏ hàng.
    expect(await countRows('CartItem')).toBe(1);
  });
});

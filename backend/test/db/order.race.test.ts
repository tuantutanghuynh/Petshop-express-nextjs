// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test tích hợp kiểm tra Transaction và Race Condition cho luồng đặt hàng & tồn kho
 * (chia theo 6 cấp độ từ L0 → L5).
 *
 * Tại sao cần kiểm tra file này:
 * - Đặt hàng, xác nhận chuyển khoản, huỷ đơn và worker hết hạn đơn đều tác động trực tiếp
 *   lên tồn kho (`stockQuantity`, `reservedQuantity`) và trạng thái đơn hàng.
 * - Khi có nhiều yêu cầu chạy đồng thời (flash sale, bấm đúp nút đặt hàng, admin thao tác
 *   song song với worker nền, hoặc mất kết nối DB giữa chừng), hệ thống rất dễ gặp lỗi bán
 *   vượt tồn kho (oversell), âm tồn kho, tạo trùng đơn, hoặc trạng thái đơn lệch với kho.
 *
 * Các luồng ghi (write paths) được kiểm thử trong file:
 * - Giữ / trừ kho khi đặt hàng       : `order.controller.ts:createOrder`
 * - Xác nhận chuyển khoản (trừ kho)  : `order.controller.ts:confirmPayment`
 * - Huỷ đơn (hoàn lại tồn kho)       : `order.controller.ts:cancelOrder`
 * - Tự động huỷ đơn hết hạn          : `workers/releaseExpiredOrders.ts`
 * - Khách bấm đặt hàng 2 lần liên tiếp: `order.controller.ts:createOrder`
 *
 * 7 bất biến dữ liệu (Invariants — luôn đối chiếu trực tiếp từ bảng DB, không tin HTTP response):
 * - I1: `stockQuantity >= 0` và `reservedQuantity >= 0` cho mọi biến thể sản phẩm.
 * - I2: `stockQuantity - reservedQuantity >= 0` (không bao giờ giữ chỗ vượt tồn kho thực).
 * - I3: Tổng số hàng đã bán (COD + chuyển khoản đã xác nhận) + tồn kho còn lại = tồn kho ban đầu.
 * - I4: `reservedQuantity` luôn bằng tổng số lượng của các đơn đang ở trạng thái `PENDING_PAYMENT`.
 * - I5: Mỗi giỏ hàng chỉ được tạo thành tối đa MỘT đơn hàng.
 * - I6: Trạng thái cuối của đơn hàng phải khớp hoàn toàn với biến động tồn kho:
 *       + `CONFIRMED` ⇒ đã trừ khỏi `stockQuantity` và không còn nằm trong `reservedQuantity`.
 *       + `CANCELLED` ⇒ hàng đã được trả về kho (không bị trừ kho, không còn giữ chỗ).
 * - I7: Khi lượng request tăng đột biến, API chỉ được trả mã lỗi nghiệp vụ hợp lệ (201/409/200),
 *       tuyệt đối không được văng lỗi 500.
 *
 * Lưu ý về connection pool: `services/prisma.ts` dùng mặc định của driver `pg` (10 kết nối).
 * Các đợt request vượt quá 10 sẽ phải xếp hàng chờ kết nối giống môi trường thực tế — kịch bản
 * này được kiểm thử có chủ đích ở cấp độ L4.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { pool, countRows, orderRow, variantStock } from './helpers/db';
import { call } from './helpers/http';
import {
  ITER,
  isBlocked,
  percentiles,
  runConcurrently,
  statusHistogram,
} from './helpers/concurrency';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { releaseExpiredOrders } from '../../workers/releaseExpiredOrders';
import { writeMetric } from './helpers/metrics';

type Variant = { id: string };

/**
 * Helper khởi tạo nhanh một shop gồm thương hiệu, sản phẩm và 1 biến thể có số lượng tồn kho
 * (`stock`), giá bán và số lượng giữ chỗ ban đầu theo yêu cầu của từng bài test.
 */
async function setupShop(
  stock: number,
  extra: { price?: number; reserved?: number } = {},
) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [
      {
        stock,
        price: extra.price ?? 50_000,
        reserved: extra.reserved ?? 0,
      },
    ],
  });
  return {
    categoryId: child.id,
    product,
    variant: product.variants[0] as Variant,
  };
}

/**
 * Tạo `n` khách hàng khác nhau, mỗi người có sẵn `quantity` sản phẩm thuộc `variantId`
 * trong giỏ hàng — mô phỏng tình huống flash sale (nhiều người cùng mua 1 món trong 1 giây).
 */
async function customersWithCart(n: number, variantId: string, quantity = 1) {
  const users = [];
  for (let i = 0; i < n; i += 1) {
    const u = await createUser();
    await fillCart(u.id, [{ variantId, quantity }]);
    users.push(u);
  }
  return users;
}

/**
 * Gửi request POST tạo đơn hàng cho một khách hàng với phương thức thanh toán chỉ định
 * (mặc định là `COD`).
 */
function checkout(token: string, method: 'COD' | 'BANK_TRANSFER' = 'COD') {
  return call('post', '/api/v1/orders', { token }).send(orderBody(method));
}

/**
 * Tạo nhanh một đơn hàng chuyển khoản đang chờ thanh toán (`PENDING_PAYMENT`),
 * đồng thời giữ chỗ `quantity` sản phẩm và trả về ID của đơn hàng vừa tạo.
 */
async function pendingTransferOrder(variantId: string, quantity = 1) {
  const u = await createUser();
  await fillCart(u.id, [{ variantId, quantity }]);
  const res = await checkout(u.token, 'BANK_TRANSFER');
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}

/**
 * Kiểm tra bất biến I1 & I2 cho một biến thể sản phẩm:
 * tồn kho >= 0, số lượng đang giữ chỗ >= 0, và phần khả dụng (`stock - reserved`) >= 0.
 */
async function expectStockSane(variantId: string) {
  const { stock, reserved } = await variantStock(variantId);
  expect({ stock, reserved, free: stock - reserved }, 'stock invariants I1/I2').toEqual({
    stock: expect.toSatisfy((v: number) => v >= 0),
    reserved: expect.toSatisfy((v: number) => v >= 0),
    free: expect.toSatisfy((v: number) => v >= 0),
  });
}

// Giữ tham chiếu tới kết nối DB đang khoá dòng (row lock) trong các test L2/L4
// để đảm bảo luôn giải phóng sau mỗi test.
let heldClient: PoolClient | null = null;

afterEach(async () => {
  // Bắt buộc ROLLBACK và nhả kết nối kể cả khi test thất bại; nếu quên giải phóng lock,
  // lệnh TRUNCATE ở `beforeEach` của test kế tiếp sẽ bị treo vô hạn.
  if (heldClient) {
    await heldClient.query('ROLLBACK').catch(() => undefined);
    heldClient.release();
    heldClient = null;
  }
});

// ---------------------------------------------------------------------------------------------
// L0 — Đường đi lý tưởng: mỗi lần chỉ có 1 request hợp lệ, không có tranh chấp đồng thời.
// ---------------------------------------------------------------------------------------------
describe('L0 ideal path', () => {
  // Bối cảnh: kho có 10 sản phẩm giá 120.000đ, khách bỏ 3 sản phẩm vào giỏ.
  // Hành động: đặt hàng bằng phương thức COD.
  // Kết quả mong đợi: trả 201, trạng thái CONFIRMED/UNPAID, giá và tổng tiền được tính lại
  // từ DB (không lấy từ client), không có thời hạn hết hạn, kho trừ ngay còn 7 và giỏ bị xoá sạch.
  it('COD checkout deducts stock immediately, snapshots prices and empties the cart', async () => {
    const { variant } = await setupShop(10, { price: 120_000 });
    const [u] = await customersWithCart(1, variant.id, 3);

    const res = await checkout(u.token, 'COD');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      orderStatus: 'CONFIRMED',
      paymentStatus: 'UNPAID',
      // Giá tổng luôn được backend tính lại từ giá trong DB, không tin dữ liệu client gửi lên
      subtotal: 360_000,
      grandTotal: 360_000,
      // Đơn COD xác nhận ngay nên không có thời hạn hết hạn thanh toán
      expiresAt: null,
    });
    expect(res.body.data.items[0]).toMatchObject({
      unitPrice: 120_000,
      quantity: 3,
      lineTotal: 360_000,
    });
    expect(await variantStock(variant.id)).toEqual({ stock: 7, reserved: 0 });
    expect(await countRows('CartItem')).toBe(0);
  });

  // Bối cảnh: kho có 10 sản phẩm, khách bỏ 2 sản phẩm vào giỏ.
  // Hành động: đặt hàng bằng phương thức chuyển khoản (`BANK_TRANSFER`).
  // Kết quả mong đợi: trả 201, trạng thái PENDING_PAYMENT/PENDING, có `expiresAt` ở tương lai,
  // kho thực vẫn giữ nguyên 10 và `reservedQuantity` tăng lên 2 (chỉ giữ chỗ chứ chưa trừ kho).
  it('bank-transfer checkout only RESERVES stock and sets a payment deadline', async () => {
    const { variant } = await setupShop(10);
    const [u] = await customersWithCart(1, variant.id, 2);

    const res = await checkout(u.token, 'BANK_TRANSFER');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      orderStatus: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
    });
    expect(new Date(res.body.data.expiresAt).getTime()).toBeGreaterThan(Date.now());
    // Hàng mới được giữ chỗ cho khách chứ chưa trừ khỏi tồn kho vật lý
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 2 });
  });

  // Bối cảnh: kho có 10 sản phẩm, 2 khách mỗi người mua 1 sản phẩm.
  // Hành động: lần lượt đặt hàng tuần tự từng người một.
  // Kết quả mong đợi: cả 2 đơn đều thành công (201) và tồn kho còn lại đúng 8.
  it('two checkouts in sequence each take their own units', async () => {
    const { variant } = await setupShop(10);
    const [a, b] = await customersWithCart(2, variant.id, 1);

    expect((await checkout(a.token)).status).toBe(201);
    expect((await checkout(b.token)).status).toBe(201);
    expect(await variantStock(variant.id)).toEqual({ stock: 8, reserved: 0 });
  });

  // Bối cảnh: trường hợp biên — kho chỉ còn đúng 4 sản phẩm, khách đặt mua cả 4.
  // Hành động: đặt hàng COD.
  // Kết quả mong đợi: trả 201, tồn kho về đúng 0 và không có giữ chỗ dư thừa.
  it('buying exactly the last units succeeds and leaves stock at 0 (boundary)', async () => {
    const { variant } = await setupShop(4);
    const [u] = await customersWithCart(1, variant.id, 4);

    expect((await checkout(u.token)).status).toBe(201);
    expect(await variantStock(variant.id)).toEqual({ stock: 0, reserved: 0 });
  });

  // Bối cảnh: kho có 10 sản phẩm, đã có 1 đơn chuyển khoản chờ thanh toán giữ chỗ 2 sản phẩm.
  // Hành động: admin gọi API xác nhận thanh toán (`confirm-payment`).
  // Kết quả mong đợi: trả 200, đơn chuyển sang CONFIRMED/PAID, xoá `expiresAt`,
  // tồn kho giảm từ 10 xuống 8 và `reservedQuantity` trả về 0.
  it('confirming a transfer turns the reservation into a real deduction', async () => {
    const { variant } = await setupShop(10);
    const admin = await createAdmin();
    const orderId = await pendingTransferOrder(variant.id, 2);

    const res = await call(
      'patch',
      `/api/v1/orders/admin/${orderId}/confirm-payment`,
      { token: admin.token },
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      orderStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      expiresAt: null,
    });
    expect(await variantStock(variant.id)).toEqual({ stock: 8, reserved: 0 });
  });
});

// ---------------------------------------------------------------------------------------------
// L1 — Tính nguyên tử (Atomicity): nếu lỗi xảy ra giữa transaction, mọi thay đổi trước đó
// phải được rollback sạch sẽ, không để lại dữ liệu dở dang hay rò rỉ kết nối DB.
// ---------------------------------------------------------------------------------------------
describe('L1 atomicity', () => {
  // Bối cảnh: giỏ hàng có 2 biến thể sản phẩm — biến thể đầu còn đủ 10 (mua 2),
  // biến thể thứ hai chỉ còn 1 nhưng khách mua 5.
  // Hành động: gửi yêu cầu đặt hàng COD.
  // Kết quả mong đợi: trả 409 OUT_OF_STOCK; 2 sản phẩm của biến thể đầu đã bị trừ trong
  // transaction phải được rollback về 10; không có Order/OrderItem nào được tạo; giỏ giữ nguyên.
  it('a multi-item order that runs out on its LAST line rolls back the lines already claimed', async () => {
    // Chuẩn bị dữ liệu: ID biến thể là UUID ngẫu nhiên và controller trừ kho theo thứ tự tăng
    // dần của variantId. Ta sắp xếp để `first` luôn bị trừ trước (thành công), sau đó `second`
    // mới kiểm tra và thiếu hàng để kích hoạt rollback.
    const { child } = await createBrand();
    const p = await createProduct(child.id, {
      variants: [{ stock: 10 }, { stock: 1 }],
    });
    const [plenty, scarce] = p.variants;
    const [first, second] = [plenty, scarce].sort((x, y) =>
      (x.id < y.id ? -1 : 1),
    );

    // Gán tồn kho cụ thể để đảm bảo biến thể xử lý sau (`second`) bị thiếu hàng
    await pool.query(
      `UPDATE "ProductVariant" SET "stockQuantity" = 10 WHERE id = $1`,
      [first.id],
    );
    await pool.query(
      `UPDATE "ProductVariant" SET "stockQuantity" = 1 WHERE id = $1`,
      [second.id],
    );

    const u = await createUser();
    await fillCart(u.id, [
      { variantId: first.id, quantity: 2 },
      // Chỉ có 1 trong kho nhưng yêu cầu 5 -> gây lỗi OUT_OF_STOCK ở dòng cuối
      { variantId: second.id, quantity: 5 },
    ]);

    // Gọi API đặt hàng
    const res = await checkout(u.token, 'COD');

    // Kiểm tra kết quả: toàn bộ transaction phải rollback hoàn toàn
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OUT_OF_STOCK');
    // 2 sản phẩm của `first` đã trừ trong transaction phải được hoàn trả về 10
    expect(await variantStock(first.id)).toEqual({ stock: 10, reserved: 0 });
    expect(await variantStock(second.id)).toEqual({ stock: 1, reserved: 0 });
    expect(await countRows('Order')).toBe(0);
    expect(await countRows('OrderItem')).toBe(0);
    // Giỏ hàng giữ nguyên 2 dòng để khách có thể điều chỉnh số lượng và đặt lại
    expect(await countRows('CartItem')).toBe(2);
  });

  // Bối cảnh: sản phẩm đã nằm trong giỏ nhưng sau đó bị chuyển trạng thái sang `archived`.
  // Hành động: khách tiến hành đặt hàng.
  // Kết quả mong đợi: bị chặn với mã 409 PRODUCT_UNAVAILABLE và tồn kho không hề bị đụng tới.
  it('a product deactivated while it sits in the cart blocks checkout without touching stock', async () => {
    const { variant, product } = await setupShop(10);
    const [u] = await customersWithCart(1, variant.id, 1);
    await pool.query(`UPDATE "Product" SET status = 'archived' WHERE id = $1`, [
      product.id,
    ]);

    const res = await checkout(u.token);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });

  // Bối cảnh: kho hết hàng (stock = 0), có 30 khách liên tiếp gọi đặt hàng đều thất bại (409).
  // Hành động: sau 30 lần thất bại, nạp thêm 1 sản phẩm vào kho và cho khách đầu tiên đặt lại.
  // Kết quả mong đợi: đơn cuối vẫn thành công (201) trong < 2 giây — chứng minh lỗi transaction
  // không làm rò rỉ kết nối khiến pool 10 kết nối bị cạn kiệt.
  it('a failed request does not leak a connection: 30 failures in a row, then a normal checkout still works', async () => {
    // Nếu lỗi trong transaction không nhả connection, pool 10 kết nối sẽ bị cạn sau 10 lần lỗi
    // và request cuối cùng sẽ bị treo mãi mãi.
    const { variant } = await setupShop(0);
    const users = await customersWithCart(30, variant.id, 1);

    for (const u of users)
      expect((await checkout(u.token)).status).toBe(409);

    await pool.query(
      `UPDATE "ProductVariant" SET "stockQuantity" = 1 WHERE id = $1`,
      [variant.id],
    );
    const started = Date.now();
    expect((await checkout(users[0].token)).status).toBe(201);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

// ---------------------------------------------------------------------------------------------
// L2 — Xen kẽ có kiểm soát (Controlled interleaving): cố tình dàn dựng thứ tự thực thi nguy
// hiểm (dùng khoá dòng `FOR UPDATE` hoặc chạy song song 2 thao tác xung đột) để kiểm chứng
// cơ chế khoá và tính nhất quán.
// ---------------------------------------------------------------------------------------------
describe('L2 controlled interleaving', () => {
  // Bối cảnh: kho còn 1 sản phẩm; một transaction khác (như admin sửa kho) giữ row lock
  // `FOR UPDATE` trên biến thể và cập nhật `stockQuantity = 0` nhưng chưa COMMIT.
  // Hành động: khách đặt mua sản phẩm đó trong lúc dòng đang bị khoá, sau đó transaction kia COMMIT.
  // Kết quả mong đợi: request đặt hàng phải chờ (blocked) thay vì đọc dữ liệu cũ rồi bán âm;
  // khi lock được nhả, PostgreSQL đánh giá lại điều kiện WHERE trên dữ liệu mới và trả 409.
  it('a checkout WAITS for a row lock held by another transaction, then sees the new value', async () => {
    const { variant } = await setupShop(1);
    const [u] = await customersWithCart(1, variant.id, 1);

    // Bước 1: Mở một transaction khác giữ khoá dòng và lấy đi sản phẩm cuối cùng
    heldClient = await pool.connect();
    await heldClient.query('BEGIN');
    await heldClient.query(
      `SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE`,
      [variant.id],
    );
    await heldClient.query(
      `UPDATE "ProductVariant" SET "stockQuantity" = 0 WHERE id = $1`,
      [variant.id],
    );

    // Bước 2: Gửi request đặt hàng và kiểm chứng nó đang bị chặn bởi row lock
    const pending = checkout(u.token).then((r) => r);
    // Câu UPDATE có điều kiện trong createOrder phải chờ lock thay vì đọc snapshot cũ ("còn 1")
    // dẫn đến bán vượt tồn kho.
    expect(await isBlocked(pending, 500)).toBe(true);

    // Bước 3: COMMIT để nhả khoá dòng
    await heldClient.query('COMMIT');
    heldClient.release();
    heldClient = null;

    // Bước 4: Kiểm tra kết quả sau khi lock được nhả
    const res = await pending;
    // PostgreSQL tự đánh giá lại mệnh đề WHERE trên phiên bản dòng MỚI: 0 - 0 >= 1 là sai,
    // nên UPDATE không ảnh hưởng dòng nào và API trả về 409.
    expect(res.status).toBe(409);
    expect(await variantStock(variant.id)).toEqual({ stock: 0, reserved: 0 });
  });

  // Bối cảnh: lặp lại `ITER` lần với 1 đơn chuyển khoản đang ở trạng thái `PENDING_PAYMENT`.
  // Hành động: chạy đồng thời (`Promise.all`) 2 request admin trên cùng 1 đơn: `confirm-payment`
  // và `cancel`.
  // Kết quả mong đợi: trạng thái cuối của đơn luôn khớp với tồn kho (bất biến I6):
  // - Nếu cuối cùng là `CONFIRMED` ⇒ `stock` giảm 1, `reserved` giữ nguyên.
  // - Nếu cuối cùng là `CANCELLED` ⇒ cả `stock` và `reserved` trở về đúng như ban đầu.
  it('confirm-payment racing cancel on the same order leaves stock consistent with the final status (I6)', async () => {
    // Rủi ro cần bắt: nếu cả 2 handler đều đọc trạng thái đơn NGOÀI transaction rồi ghi không
    // điều kiện, cả 2 có thể cùng thấy PENDING_PAYMENT -> confirm trừ kho + trừ giữ chỗ,
    // còn cancel lại "nhả giữ chỗ" thêm một lần nữa gây sai lệch tồn kho.
    const { variant } = await setupShop(100);
    const admin = await createAdmin();
    const violations: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const before = await variantStock(variant.id);
      const orderId = await pendingTransferOrder(variant.id, 1);

      // Bắn đồng thời confirm-payment và cancel vào cùng một đơn hàng
      const [confirm, cancel] = await Promise.all([
        call('patch', `/api/v1/orders/admin/${orderId}/confirm-payment`, {
          token: admin.token,
        }),
        call('patch', `/api/v1/orders/admin/${orderId}/cancel`, {
          token: admin.token,
        }),
      ]);

      const after = await variantStock(variant.id);
      const order = await orderRow(orderId);

      // Tính tồn kho kỳ vọng dựa trên trạng thái cuối cùng (I6). Lưu ý: chuyển từ CONFIRMED
      // sang CANCELLED là hợp lệ và phải hoàn trả hàng lại vào `stockQuantity`.
      const expected =
        order.orderStatus === 'CONFIRMED'
          ? { stock: before.stock - 1, reserved: before.reserved }
          : { stock: before.stock, reserved: before.reserved };

      if (
        after.stock !== expected.stock ||
        after.reserved !== expected.reserved
      ) {
        violations.push({
          iteration: i,
          status: order.orderStatus,
          confirm: confirm.status,
          cancel: cancel.status,
          before,
          after,
          expected,
        });
      }
    }

    expect(
      violations,
      'stock drifted away from what the final order status says',
    ).toEqual([]);
    await expectStockSane(variant.id);
  });
});

// ---------------------------------------------------------------------------------------------
// L3 — Tranh chấp cao (High contention): hàng chục request đánh vào cùng một dòng sản phẩm
// tại cùng một thời điểm (mô phỏng flash sale, giỏ nhiều món chéo nhau, đo độ trễ p50/p95).
// ---------------------------------------------------------------------------------------------
describe('L3 high contention', () => {
  // Bối cảnh: kho có 10 sản phẩm, 30 khách khác nhau mỗi người muốn mua 1 (lặp `ITER` vòng).
  // Hành động: cả 30 khách cùng bấm đặt hàng COD đồng thời qua `Promise.all`.
  // Kết quả mong đợi: đúng 10 đơn thành công (201), đúng 20 đơn nhận 409 OUT_OF_STOCK,
  // tồn kho cuối = 0, giữ chỗ = 0, và DB có đúng 10 OrderItem (I1, I3, I7).
  it(`never oversells under a COD flash sale: 30 buyers, 10 units, repeated ${ITER}x (I1, I3, I7)`, async () => {
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const { variant } = await setupShop(10);
      const users = await customersWithCart(30, variant.id, 1);

      // Giả lập 30 người cùng bấm đặt hàng ở cùng một tích tắc
      const responses = await Promise.all(users.map((u) => checkout(u.token)));

      const hist = statusHistogram(responses);
      const { stock, reserved } = await variantStock(variant.id);
      const orders = await countRows('OrderItem', `"variantId" = $1`, [
        variant.id,
      ]);
      const outOfStockOnly = responses
        .filter((r) => r.status === 409)
        .every((r) => r.body.error.code === 'OUT_OF_STOCK');

      if (
        hist[201] !== 10 ||
        hist[409] !== 20 ||
        stock !== 0 ||
        reserved !== 0 ||
        orders !== 10 ||
        !outOfStockOnly
      ) {
        failures.push({ iteration: i, hist, stock, reserved, orders });
      }
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: kho có 10 sản phẩm, 30 khách mỗi người đặt mua 1 bằng chuyển khoản (lặp `ITER` vòng).
  // Hành động: 30 request `BANK_TRANSFER` gửi đồng thời.
  // Kết quả mong đợi: chỉ tối đa 10 đơn tạo thành công (201), `stock` vẫn = 10, `reserved` = 10,
  // và có đúng 10 đơn đang ở trạng thái `PENDING_PAYMENT` (không giữ chỗ quá tồn kho — I2, I4).
  it(`never over-reserves under a bank-transfer rush: 30 buyers, 10 units, repeated ${ITER}x (I2, I4)`, async () => {
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const { variant } = await setupShop(10);
      const users = await customersWithCart(30, variant.id, 1);

      const responses = await Promise.all(
        users.map((u) => checkout(u.token, 'BANK_TRANSFER')),
      );

      const hist = statusHistogram(responses);
      const { stock, reserved } = await variantStock(variant.id);
      const pending = await countRows(
        'Order',
        `"orderStatus" = 'PENDING_PAYMENT'`,
      );

      if (
        hist[201] !== 10 ||
        stock !== 10 ||
        reserved !== 10 ||
        pending !== 10
      ) {
        failures.push({ iteration: i, hist, stock, reserved, pending });
      }

      // Dọn dữ liệu đơn/giỏ giữa các vòng lặp để đếm chính xác ở vòng tiếp theo
      await pool.query(
        'TRUNCATE "Order", "OrderItem", "CartItem", "Cart" CASCADE',
      );
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: kho có 10 sản phẩm; 12 khách mua số lượng khác nhau (4 khách mua 1, 4 mua 3, 4 mua 7).
  // Hành động: cả 12 khách đặt hàng đồng thời, lặp lại `ITER` vòng.
  // Kết quả mong đợi: tổng số lượng bán <= 10, `sold + stock === 10` (I3), và không có đơn nào
  // bị tách bán một phần (mỗi dòng đơn hàng giữ đúng số lượng yêu cầu ban đầu: 1, 3 hoặc 7).
  it('mixed quantities (1, 3, 7) against 10 units never sell more than 10 and never split an order', async () => {
    for (let i = 0; i < ITER; i += 1) {
      const { variant } = await setupShop(10);
      const users = [
        ...(await customersWithCart(4, variant.id, 1)),
        ...(await customersWithCart(4, variant.id, 3)),
        ...(await customersWithCart(4, variant.id, 7)),
      ];

      await Promise.all(users.map((u) => checkout(u.token)));

      const { rows } = await pool.query<{ sold: string | null }>(
        `SELECT sum(quantity)::text AS sold FROM "OrderItem" WHERE "variantId" = $1`,
        [variant.id],
      );
      const sold = Number(rows[0].sold ?? 0);
      const { stock } = await variantStock(variant.id);

      expect(sold).toBeLessThanOrEqual(10);
      // Bất biến I3: tổng hàng đã bán cộng tồn kho còn lại luôn bảo toàn bằng 10
      expect(sold + stock).toBe(10);

      // Kiểm tra không có đơn nào bị đáp ứng một phần (partial fulfilment)
      const { rows: lines } = await pool.query<{ quantity: number }>(
        `SELECT quantity FROM "OrderItem"`,
      );
      for (const l of lines)
        expect([1, 3, 7]).toContain(l.quantity);

      await pool.query(
        'TRUNCATE "Order", "OrderItem", "CartItem", "Cart" CASCADE',
      );
    }
  });

  // Bối cảnh: 2 biến thể A và B đều có 100 tồn kho; 20 khách đều mua cả A và B nhưng thứ tự
  // thêm vào giỏ xen kẽ (khách lẻ: A rồi B; khách chẵn: B rồi A).
  // Hành động: cả 20 khách đặt hàng đồng thời.
  // Kết quả mong đợi: tất cả 20 đơn đều thành công (201), không xảy ra deadlock PostgreSQL
  // (mã 40P01 → 500) vì controller luôn sắp xếp khoá theo thứ tự `variantId`; cả A và B còn 80.
  it('overlapping multi-item orders do not deadlock (lines are locked in id order)', async () => {
    // Nếu khoá theo thứ tự giỏ hàng, nửa số giao dịch khoá (A -> B) và nửa còn lại khoá (B -> A)
    // sẽ tạo vòng chờ deadlock khiến PostgreSQL huỷ giao dịch. Nhờ sắp xếp theo variantId nên
    // mọi giao dịch đều xin khoá cùng một chiều.
    const { child } = await createBrand();
    const p = await createProduct(child.id, {
      variants: [{ stock: 100 }, { stock: 100 }],
    });
    const [a, b] = p.variants;
    const users = [];

    for (let i = 0; i < 20; i += 1) {
      const u = await createUser();
      // Đảo xen kẽ thứ tự thêm 2 biến thể vào giỏ để cố tình thử gây deadlock
      await fillCart(
        u.id,
        i % 2
          ? [
              { variantId: a.id, quantity: 1 },
              { variantId: b.id, quantity: 1 },
            ]
          : [
              { variantId: b.id, quantity: 1 },
              { variantId: a.id, quantity: 1 },
            ],
      );
      users.push(u);
    }

    const responses = await Promise.all(users.map((u) => checkout(u.token)));

    expect(statusHistogram(responses)).toEqual({ 201: 20 });
    expect(await variantStock(a.id)).toEqual({ stock: 80, reserved: 0 });
    expect(await variantStock(b.id)).toEqual({ stock: 80, reserved: 0 });
  });

  // Bối cảnh: đo hiệu năng với 3 mức tải đồng thời N = 10, 30, 60 (đủ hàng cho tất cả).
  // Hành động: bắn đồng thời N request đặt hàng, ghi lại thời gian phản hồi từng request.
  // Kết quả mong đợi: ghi chỉ số p50/p95 ra file metric để theo dõi và tất cả N đơn đều trả 201.
  it('records latency percentiles for N = 10 / 30 / 60 concurrent checkouts', async () => {
    // Bài test này không đặt ngưỡng pass/fail về tốc độ mà dùng để thu thập số liệu báo cáo:
    // nếu p95 tăng vọt theo N, chứng tỏ request đang phải xếp hàng chờ pool 10 hoặc lock bị rộng.
    const result: Record<
      number,
      { p50: number; p95: number; statuses: Record<number, number> }
    > = {};

    for (const n of [10, 30, 60]) {
      const { variant } = await setupShop(n);
      const users = await customersWithCart(n, variant.id, 1);
      const timings: number[] = [];

      const responses = await Promise.all(
        users.map(async (u) => {
          const t = Date.now();
          const r = await checkout(u.token);
          timings.push(Date.now() - t);
          return r;
        }),
      );

      result[n] = {
        ...percentiles(timings),
        statuses: statusHistogram(responses),
      };
      await pool.query(
        'TRUNCATE "Order", "OrderItem", "CartItem", "Cart" CASCADE',
      );
    }

    writeMetric('checkout-latency', result);
    for (const n of [10, 30, 60])
      expect(result[n].statuses[201]).toBe(n);
  });
});

// ---------------------------------------------------------------------------------------------
// L4 — Sự cố hạ tầng (Infrastructure failures): cạn connection pool khi tải đột biến hoặc
// kết nối DB bị ngắt đột ngột giữa transaction.
// ---------------------------------------------------------------------------------------------
describe('L4 infrastructure failures', () => {
  // Bối cảnh: kho có 20 sản phẩm, 100 khách cùng đặt hàng trên pool chỉ có 10 kết nối DB.
  // Hành động: bắn đồng thời 100 request đặt hàng qua `Promise.all`.
  // Kết quả mong đợi: tổng tồn kho còn lại + số đơn đã tạo luôn bằng đúng 20 (I3),
  // và toàn bộ phản hồi chỉ gồm 201 và 409 — tuyệt đối không được phát sinh lỗi 500 (I7).
  it('a burst larger than the connection pool (100 buyers, pool of 10) answers only 201/409, never 500 (I7)', async () => {
    // Prisma mặc định chờ tối đa `maxWait` (2s) để xin kết nối cho interactive transaction.
    // 100 checkout cùng lúc trên 10 kết nối dễ vượt ngưỡng này và ném lỗi P2028; nếu
    // errorHandler không xử lý sẽ rơi thành 500 thay vì chờ hoặc trả mã bận hợp lệ.
    const { variant } = await setupShop(20);
    const users = await customersWithCart(100, variant.id, 1);

    const responses = await Promise.all(users.map((u) => checkout(u.token)));

    const hist = statusHistogram(responses);
    const { stock } = await variantStock(variant.id);

    // Bất kể mã trạng thái HTTP ra sao, tổng hàng bán + hàng còn vẫn phải chính xác (I3)
    expect(stock + (await countRows('Order'))).toBe(20);
    expect(
      Object.keys(hist).sort(),
      `statuses seen: ${JSON.stringify(hist)}`,
    ).toEqual(['201', '409']);
  });

  // Bối cảnh: kho có 5 sản phẩm; khách `u` đặt hàng và bị giữ lại giữa transaction bằng row lock.
  // Hành động: dùng `pg_terminate_backend` ngắt đột ngột kết nối DB đang chạy transaction của `u`
  // (mô phỏng đứt mạng / failover DB), rồi cho khách `v` đặt hàng ngay sau đó.
  // Kết quả mong đợi: request của `u` kết thúc sạch với lỗi >= 500 chuẩn format (không treo),
  // không có đơn dở dang nào bị ghi vào DB, kho vẫn nguyên 5, và khách `v` đặt hàng thành công (201).
  it('a connection killed in the middle of the checkout transaction leaves no half-written order and the pool recovers', async () => {
    const { variant } = await setupShop(5);
    const [u, v] = await customersWithCart(2, variant.id, 1);

    // Bước 1: Giữ khoá dòng để transaction đặt hàng của `u` phải dừng lại ngay câu UPDATE đầu tiên
    heldClient = await pool.connect();
    await heldClient.query('BEGIN');
    await heldClient.query(
      `SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE`,
      [variant.id],
    );
    const pending = checkout(u.token).then((r) => r);
    expect(await isBlocked(pending, 500)).toBe(true);

    // Bước 2: Tìm PID của backend PostgreSQL đang chờ khoá và chấm dứt nó đột ngột
    // (tương đương sự cố failover DB hoặc rớt kết nối mạng)
    const { rows } = await pool.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%ProductVariant%' AND pid <> pg_backend_pid()`,
    );
    expect(rows.length).toBe(1);
    await pool.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
    await heldClient.query('ROLLBACK');
    heldClient.release();
    heldClient = null;

    // Bước 3: Request phải kết thúc (không bị treo) với mã lỗi server chuẩn cấu trúc error...
    const res = await pending;
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.body.error).toBeTruthy();

    // ...không có dữ liệu nào bị ghi dở dang vào DB...
    expect(await countRows('Order')).toBe(0);
    expect(await variantStock(variant.id)).toEqual({ stock: 5, reserved: 0 });

    // ...và pool tự phục hồi để phục vụ bình thường khách hàng kế tiếp trên kết nối mới.
    expect((await checkout(v.token)).status).toBe(201);
  });
});

// ---------------------------------------------------------------------------------------------
// L5 — Hỗn loạn & lặp lại (Chaos & repetition): khách bấm đúp / bão retry, admin bấm đúp
// xác nhận hoặc huỷ đơn, và nhiều worker hết hạn đơn chạy chồng chéo với thao tác admin.
// ---------------------------------------------------------------------------------------------
describe('L5 chaos and repetition', () => {
  // Bối cảnh: kho có 10 sản phẩm, 1 khách có 1 sản phẩm trong giỏ (lặp `ITER` vòng).
  // Hành động: cùng một khách gửi 2 request đặt hàng giống hệt nhau tại cùng thời điểm
  // (mô phỏng bấm đúp nút "Đặt hàng").
  // Kết quả mong đợi: chỉ tạo duy nhất 1 đơn hàng và trừ kho đúng 1 sản phẩm còn 9 (I5).
  it('the same customer double-clicking "Đặt hàng" gets ONE order, not two (I5)', async () => {
    // Rủi ro cần bắt: nếu `createOrder` đọc giỏ hàng NGOÀI transaction và không khoá dòng giỏ
    // (hoặc không có Idempotency-Key), cả 2 request đều thấy giỏ đầy và cùng tạo 2 đơn trùng.
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const { variant } = await setupShop(10);
      const [u] = await customersWithCart(1, variant.id, 1);

      const responses = await Promise.all([
        checkout(u.token),
        checkout(u.token),
      ]);

      const orders = await countRows('Order', `"userId" = $1`, [u.id]);
      const { stock } = await variantStock(variant.id);

      if (orders !== 1 || stock !== 9) {
        failures.push({
          iteration: i,
          orders,
          stock,
          statuses: statusHistogram(responses),
        });
      }
    }

    expect(failures, 'duplicate orders created from one cart').toEqual([]);
  });

  // Bối cảnh: kho có 10 sản phẩm, 1 khách có 2 sản phẩm trong giỏ.
  // Hành động: gửi đồng thời 5 request đặt hàng giống nhau (mô phỏng mạng chập chờn gây bão retry).
  // Kết quả mong đợi: chỉ đúng 1 request trả 201, DB chỉ có 1 đơn hàng, tồn kho trừ đúng 2 còn 8.
  it('a retry storm (5 identical submits while the first is still running) still yields one order', async () => {
    const { variant } = await setupShop(10);
    const [u] = await customersWithCart(1, variant.id, 2);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => checkout(u.token)),
    );

    expect(statusHistogram(responses)[201]).toBe(1);
    expect(await countRows('Order')).toBe(1);
    expect(await variantStock(variant.id)).toEqual({ stock: 8, reserved: 0 });
  });

  // Bối cảnh: có 1 đơn chuyển khoản chờ thanh toán (lặp `ITER` vòng).
  // Hành động: gửi đồng thời 2 request `confirm-payment` vào cùng đơn đó (admin bấm đúp hoặc
  // webhook thanh toán gọi lại 2 lần).
  // Kết quả mong đợi: đúng 1 request thành công (200) và 1 request bị từ chối (409),
  // tồn kho chỉ bị trừ đúng 1 lần và không làm âm `reservedQuantity`.
  it('confirm-payment sent twice at once (double click / webhook retry) deducts stock once', async () => {
    const { variant } = await setupShop(100);
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const before = await variantStock(variant.id);
      const orderId = await pendingTransferOrder(variant.id, 1);

      const responses = await Promise.all([
        call('patch', `/api/v1/orders/admin/${orderId}/confirm-payment`, {
          token: admin.token,
        }),
        call('patch', `/api/v1/orders/admin/${orderId}/confirm-payment`, {
          token: admin.token,
        }),
      ]);

      const after = await variantStock(variant.id);
      const hist = statusHistogram(responses);

      if (
        after.stock !== before.stock - 1 ||
        after.reserved !== before.reserved ||
        hist[200] !== 1 ||
        hist[409] !== 1
      ) {
        failures.push({ iteration: i, before, after, hist });
      }
    }

    expect(failures, 'payment applied twice').toEqual([]);
    await expectStockSane(variant.id);
  });

  // Bối cảnh: kho có 100 sản phẩm, có 1 đơn chuyển khoản đang giữ chỗ 1 sản phẩm (lặp `ITER` vòng).
  // Hành động: admin gửi đồng thời 2 request `cancel` cho cùng 1 đơn hàng.
  // Kết quả mong đợi: phần giữ chỗ chỉ được giải phóng đúng 1 lần (`reserved === 0`, `stock === 100`),
  // không bị trừ đúp khiến `reserved` xuống âm.
  it('cancel sent twice at once releases the reservation once', async () => {
    const { variant } = await setupShop(100);
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const orderId = await pendingTransferOrder(variant.id, 1);

      const responses = await Promise.all([
        call('patch', `/api/v1/orders/admin/${orderId}/cancel`, {
          token: admin.token,
        }),
        call('patch', `/api/v1/orders/admin/${orderId}/cancel`, {
          token: admin.token,
        }),
      ]);

      const after = await variantStock(variant.id);

      if (after.reserved !== 0 || after.stock !== 100) {
        failures.push({
          iteration: i,
          after,
          hist: statusHistogram(responses),
        });
      }
    }

    expect(failures, 'reservation released twice').toEqual([]);
  });

  // Bối cảnh: tạo 10 đơn chuyển khoản đang giữ chỗ (tổng 10 sản phẩm) và chỉnh `expiresAt` về
  // 1 phút trước để tất cả đều đã quá hạn.
  // Hành động: chạy đồng thời 2 instance của worker `releaseExpiredOrders()` qua `Promise.all`.
  // Kết quả mong đợi: tổng số đơn mà 2 worker xử lý là đúng 10 (mỗi đơn chỉ được nhận bởi 1
  // worker), tồn kho nguyên 100, `reserved` về 0, và cả 10 đơn chuyển sang CANCELLED/EXPIRED.
  it('two sweeper instances running at once release each expired order exactly once', async () => {
    const { variant } = await setupShop(100);
    const ids = [];

    for (let i = 0; i < 10; i += 1)
      ids.push(await pendingTransferOrder(variant.id, 1));

    await pool.query(
      `UPDATE "Order" SET "expiresAt" = now() - interval '1 minute'`,
    );

    // Giả lập 2 tiến trình worker cron chạy trùng thời điểm
    const [a, b] = await Promise.all([
      releaseExpiredOrders(),
      releaseExpiredOrders(),
    ]);

    // Mỗi đơn chỉ được xử lý và đếm bởi duy nhất một worker
    expect(a + b).toBe(10);
    expect(await variantStock(variant.id)).toEqual({ stock: 100, reserved: 0 });
    expect(
      await countRows(
        'Order',
        `"orderStatus" = 'CANCELLED' AND "paymentStatus" = 'EXPIRED'`,
      ),
    ).toBe(10);
  });

  // Bối cảnh: có 1 đơn chuyển khoản vừa quá hạn (`expiresAt` ở quá khứ), lặp `ITER` vòng.
  // Hành động: admin gọi `cancel` cùng lúc worker `releaseExpiredOrders()` đang quét hết hạn đơn đó.
  // Kết quả mong đợi: tồn kho giữ chỗ chỉ được giải phóng đúng 1 lần (`stock === 100`, `reserved === 0`).
  it('an admin cancelling an order while the sweeper expires it does not release the stock twice', async () => {
    const { variant } = await setupShop(100);
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const orderId = await pendingTransferOrder(variant.id, 1);
      await pool.query(
        `UPDATE "Order" SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`,
        [orderId],
      );

      const [cancel] = await Promise.all([
        call('patch', `/api/v1/orders/admin/${orderId}/cancel`, {
          token: admin.token,
        }),
        releaseExpiredOrders(),
      ]);

      const after = await variantStock(variant.id);

      if (after.reserved !== 0 || after.stock !== 100) {
        failures.push({ iteration: i, after, cancel: cancel.status });
      }
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: đơn chuyển khoản vừa quá hạn (`expiresAt` ở quá khứ), lặp `ITER` vòng.
  // Hành động: admin bấm `confirm-payment` đúng lúc worker `releaseExpiredOrders()` chạy quét đơn đó.
  // Kết quả mong đợi: hệ thống phải chốt về ĐÚNG MỘT trạng thái nhất quán:
  // - Hoặc CONFIRMED/PAID với `stock` giảm 1 và `reserved` giữ nguyên.
  // - Hoặc CANCELLED/EXPIRED với `stock` và `reserved` nguyên vẹn như trước khi đặt.
  it('an admin confirming a payment while the sweeper expires the same order ends in ONE consistent state', async () => {
    // Tình huống nguy hiểm nhất từng phát hiện khi review: worker huỷ đơn và nhả giữ chỗ trước,
    // nhưng confirm-payment (đã đọc PENDING_PAYMENT từ trước) vẫn chạy tiếp -> trừ kho + trừ
    // giữ chỗ lần nữa rồi ghi đè trạng thái thành CONFIRMED/PAID, làm `reservedQuantity` bị âm.
    const { variant } = await setupShop(100);
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      const before = await variantStock(variant.id);
      const orderId = await pendingTransferOrder(variant.id, 1);
      await pool.query(
        `UPDATE "Order" SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`,
        [orderId],
      );

      await Promise.all([
        call('patch', `/api/v1/orders/admin/${orderId}/confirm-payment`, {
          token: admin.token,
        }),
        releaseExpiredOrders(),
      ]);

      const after = await variantStock(variant.id);
      const order = await orderRow(orderId);

      // Kiểm tra 1 trong 2 trạng thái đích hợp lệ (không được rơi vào trạng thái lai ghép)
      const consistent =
        (order.orderStatus === 'CONFIRMED' &&
          order.paymentStatus === 'PAID' &&
          after.stock === before.stock - 1 &&
          after.reserved === before.reserved) ||
        (order.orderStatus === 'CANCELLED' &&
          order.paymentStatus === 'EXPIRED' &&
          after.stock === before.stock &&
          after.reserved === before.reserved);

      if (!consistent) {
        failures.push({
          iteration: i,
          status: `${order.orderStatus}/${order.paymentStatus}`,
          before,
          after,
        });
      }
    }

    expect(failures).toEqual([]);
    await expectStockSane(variant.id);
  });
});

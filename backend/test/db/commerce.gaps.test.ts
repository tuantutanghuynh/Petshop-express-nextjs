// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { pool, countRows, orderRow, variantStock } from './helpers/db';
import { call } from './helpers/http';
import { isBlocked, ITER } from './helpers/concurrency';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import prisma from '../../services/prisma';
import {
  releaseExpiredOrders,
  startExpiredOrderSweeper,
} from '../../workers/releaseExpiredOrders';
import { logger } from '../../utils/logger';

// =============================================================================================
// Bộ test bổ sung cho các luồng ghi dữ liệu thương mại (commerce write paths).
//
// Các bộ test trước đã kiểm tra luồng đặt hàng cơ bản, xác nhận/huỷ đơn, refresh token và
// chỉnh sửa tồn kho. File này tập trung vào những trường hợp biên và tranh chấp dễ bị bỏ sót:
//   1. Tranh chấp (race condition) khi khách vừa sửa giỏ hàng vừa bấm đặt hàng:
//      Luồng checkout khoá dòng Cart, nhưng các thao tác PATCH / DELETE trên dòng CartItem
//      nếu không chờ khoá đúng cách có thể chen vào giữa lúc checkout đã đọc giỏ và lúc xoá giỏ.
//   2. Các trường hợp biên về giá tiền và giới hạn kiểu số nguyên 32-bit (Int) của PostgreSQL.
//   3. Hành vi nội tại của worker dọn đơn hết hạn (releaseExpiredOrders / startExpiredOrderSweeper):
//      xử lý lỗi DB, cơ chế timer unref, bỏ qua đơn hợp lệ và xử lý lượng lớn đơn quá hạn.
//
// Kỹ thuật ép race condition có chủ đích:
//   Test sẽ mở một kết nối DB riêng để giữ khoá dòng (FOR UPDATE) trên ProductVariant.
//   Nhờ đó transaction checkout bị "đứng chờ" ngay bên trong bước trừ tồn kho — tức là đã đọc
//   xong giỏ hàng nhưng chưa commit. Mọi thao tác sửa giỏ gửi trong cửa sổ này sẽ tạo ra
//   đúng kịch bản tranh chấp thực tế thay vì phụ thuộc may rủi.
// =============================================================================================

// Lưu kết nối PostgreSQL đang giữ khoá dòng (nếu có) để luôn dọn dẹp sạch sau mỗi test
let held: PoolClient | null = null;

// Sau mỗi test: khôi phục toàn bộ mock của Vitest và giải phóng khoá DB nếu test bị lỗi giữa chừng
afterEach(async () => {
  vi.restoreAllMocks();
  if (held) {
    await held.query('ROLLBACK').catch(() => undefined);
    held.release();
    held = null;
  }
});

// Helper tạo nhanh một khách hàng cùng 1 sản phẩm và 1 dòng giỏ hàng sẵn sàng để đặt đơn
async function shopper(stock = 10, quantity = 1, price = 50_000) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock, price }],
  });
  const user = await createUser();
  const cart = await fillCart(user.id, [
    { variantId: product.variants[0].id, quantity },
  ]);
  const line = await prisma.cartItem.findFirstOrThrow({
    where: { cartId: cart.id },
  });

  return { user, variant: product.variants[0], lineId: line.id };
}

// Helper mở kết nối riêng và khoá dòng ProductVariant bằng SELECT ... FOR UPDATE.
// Khi checkout chạy sau đó, nó sẽ đọc xong giỏ hàng rồi bị chặn tại lệnh UPDATE "ProductVariant",
// giúp giữ transaction checkout mở lơ lửng ngay giữa chừng để test gửi request chen ngang.
async function parkCheckoutInsideStockClaim(variantId: string) {
  held = await pool.connect();
  await held.query('BEGIN');
  await held.query(`SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE`, [
    variantId,
  ]);
}

// Helper nhả khoá dòng ProductVariant (ROLLBACK transaction giữ khoá) để checkout chạy tiếp
async function releaseParkedCheckout() {
  await held!.query('ROLLBACK');
  held!.release();
  held = null;
}

// Helper truy vấn trực tiếp các dòng còn lại trong giỏ hàng của người dùng từ DB
async function cartLines(userId: string) {
  const { rows } = await pool.query<{ variantId: string; quantity: number }>(
    `SELECT ci."variantId", ci.quantity FROM "CartItem" ci JOIN "Cart" c ON c.id = ci."cartId" WHERE c."userId" = $1`,
    [userId],
  );
  return rows;
}

// =============================================================================================
// Nhóm 1: Kiểm thử tranh chấp (race condition) khi sửa/xoá/thêm giỏ hàng song song với checkout
// =============================================================================================
describe('L2 race — cart edits during a checkout', () => {
  // Bối cảnh: Khách có 1 sản phẩm (số lượng 1) trong giỏ và checkout đang tạm dừng ở bước trừ kho.
  // Hành động: Gửi PATCH đổi số lượng lên 3 ngay trong lúc checkout đang chạy, sau đó nhả khoá.
  // Mong đợi: Nếu PATCH trả 200 thì số lượng 3 phải nằm trong đơn hoặc còn trong giỏ (không bị mất);
  //           nếu checkout chạy xong trước và xoá giỏ thì PATCH phải trả 404 rõ ràng.
  it('changing a quantity while checkout runs is never silently lost', async () => {
    // Bất biến cần đảm bảo: một lệnh PATCH trả về 200 với quantity = 3 không bao giờ được biến mất âm thầm
    // — nó phải nằm trong đơn (nếu vào trước lúc checkout đọc giỏ) hoặc vẫn còn trong giỏ.
    const { user, variant, lineId } = await shopper(10, 1);

    // Chuẩn bị: khoá variant để ép checkout dừng lại ngay sau khi đọc giỏ hàng
    await parkCheckoutInsideStockClaim(variant.id);

    // Gọi API: khởi chạy checkout và xác nhận nó đã thực sự bị chặn tại bước chờ khoá variant
    const pending = call('post', '/api/v1/orders', { token: user.token })
      .send(orderBody('COD'))
      .then((r) => r);
    expect(await isBlocked(pending, 400)).toBe(true);

    // Gửi yêu cầu sửa số lượng giỏ hàng chen ngang trong lúc checkout đang chờ
    const patchPending = call('patch', `/api/v1/cart/items/${lineId}`, {
      token: user.token,
    })
      .send({ quantity: 3 })
      .then((r) => r);
    const patchBlocked = await isBlocked(patchPending, 400);

    // Nhả khoá để cả hai request checkout và PATCH hoàn tất song song
    await releaseParkedCheckout();
    const [order, patch] = await Promise.all([pending, patchPending]);

    // Kiểm tra kết quả: đơn tạo thành công và thay đổi số lượng không bị nuốt mất
    expect(order.status).toBe(201);
    const ordered = order.body.data.items[0].quantity;
    const inCart = (await cartLines(user.id)).find(
      (l) => l.variantId === variant.id,
    )?.quantity;

    if (patch.status === 200) {
      expect(
        { ordered, inCart, patchBlocked },
        'PATCH answered 200 but its quantity vanished',
      ).toSatisfy(
        (s: { ordered: number; inCart?: number }) =>
          s.ordered === 3 || s.inCart === 3,
      );
    } else {
      // Dòng giỏ hàng đã bị xoá sau khi checkout commit xong: trả về 404 là phản hồi trung thực
      expect(patch.status).toBe(404);
    }
  });

  // Bối cảnh: Khách có 1 sản phẩm trong giỏ và checkout đang tạm dừng ở bước trừ kho.
  // Hành động: Gửi DELETE xoá sản phẩm đó khỏi giỏ ngay trong lúc checkout đang xử lý.
  // Mong đợi: Không bao giờ xảy ra trạng thái mâu thuẫn "DELETE báo 200 thành công" nhưng
  //           đơn hàng tạo ra vẫn chứa đúng sản phẩm vừa bị xoá.
  it('removing a line while checkout runs does not leave it in the order behind the customer\'s back', async () => {
    // Chuẩn bị: tạo giỏ hàng và giữ khoá variant để treo transaction checkout
    const { user, variant, lineId } = await shopper(10, 1);
    await parkCheckoutInsideStockClaim(variant.id);

    // Gọi API: gửi checkout (đợi bị chặn) rồi gửi DELETE dòng giỏ hàng chen ngang
    const pending = call('post', '/api/v1/orders', { token: user.token })
      .send(orderBody('COD'))
      .then((r) => r);
    expect(await isBlocked(pending, 400)).toBe(true);

    const delPending = call('delete', `/api/v1/cart/items/${lineId}`, {
      token: user.token,
    }).then((r) => r);
    await isBlocked(delPending, 400);

    // Nhả khoá để hai request chạy tiếp và chờ cả hai trả kết quả
    await releaseParkedCheckout();
    const [order, del] = await Promise.all([pending, delPending]);

    // Kiểm tra kết quả: hoặc DELETE thắng (đơn bị từ chối vì giỏ rỗng), hoặc checkout thắng
    // (DELETE bị báo dòng không còn). Cả hai cùng thành công trên cùng 1 món là lỗi nghiêm trọng.
    const deletedOk = del.status === 200;
    const orderContainsIt =
      order.status === 201 &&
      order.body.data.items.some(
        (i: { variantId: string }) => i.variantId === variant.id,
      );
    expect({ deleteSaid200: deletedOk, orderContainsIt }).not.toEqual({
      deleteSaid200: true,
      orderContainsIt: true,
    });
  });

  // Bối cảnh: Khách đang checkout sản phẩm A, đồng thời thêm mới sản phẩm B (số lượng 2) vào giỏ.
  // Hành động: Treo checkout của sản phẩm A, gửi POST thêm sản phẩm B vào giỏ, rồi nhả khoá.
  // Mong đợi: Đơn hàng chỉ chứa sản phẩm A, còn sản phẩm B vẫn được giữ nguyên trong giỏ hàng
  //           cho lần mua sau (không bị bước xoá giỏ của checkout quét nhầm).
  it('adding an item while checkout runs keeps the new item in the cart for next time', async () => {
    // Chuẩn bị: sản phẩm A đã có sẵn trong giỏ, tạo thêm sản phẩm B để thêm mới khi đang checkout
    const { user, variant } = await shopper(10, 1);
    const { child } = await createBrand();
    const other = await createProduct(child.id, { variants: [{ stock: 10 }] });
    await parkCheckoutInsideStockClaim(variant.id);

    // Gọi API: bắt đầu checkout sản phẩm A, sau đó gọi POST thêm sản phẩm B chen vào giữa
    const pending = call('post', '/api/v1/orders', { token: user.token })
      .send(orderBody('COD'))
      .then((r) => r);
    expect(await isBlocked(pending, 400)).toBe(true);

    const addPending = call('post', '/api/v1/cart/items', { token: user.token })
      .send({ variantId: other.variants[0].id, quantity: 2 })
      .then((r) => r);
    await isBlocked(addPending, 400);

    // Nhả khoá cho cả hai request hoàn tất
    await releaseParkedCheckout();
    const [order, add] = await Promise.all([pending, addPending]);

    // Kiểm tra kết quả: đơn chỉ có sản phẩm A, request thêm B thành công và B còn lại trong giỏ
    expect(order.status).toBe(201);
    expect(
      order.body.data.items.map((i: { variantId: string }) => i.variantId),
    ).toEqual([variant.id]);
    expect(add.status).toBe(201);
    expect(await cartLines(user.id)).toEqual([
      { variantId: other.variants[0].id, quantity: 2 },
    ]);
  });

  // Bối cảnh: Chạy lặp lại nhiều vòng (ITER lần) để stress-test tranh chấp tự nhiên không dùng khoá giả.
  // Hành động: Mỗi vòng bắn đồng thời checkout và PATCH đổi số lượng lên 4 bằng Promise.all.
  // Mong đợi: Số lượng tồn kho thực tế bị trừ luôn khớp tuyệt đối với số lượng ghi trên đơn hàng
  //           (0 lần sai lệch trên toàn bộ các vòng lặp).
  it(`a burst of quantity changes racing checkouts never yields an order whose lines disagree with stock — ${ITER}x`, async () => {
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị dữ liệu mới và chụp tồn kho ban đầu trước khi bắn 2 request song song
      const { user, variant, lineId } = await shopper(50, 1);
      const before = await variantStock(variant.id);

      // Gọi song song checkout và PATCH đổi số lượng để tạo cuộc đua tự nhiên giữa 2 request
      const [order] = await Promise.all([
        call('post', '/api/v1/orders', { token: user.token }).send(
          orderBody('COD'),
        ),
        call('patch', `/api/v1/cart/items/${lineId}`, {
          token: user.token,
        }).send({ quantity: 4 }),
      ]);

      // Kiểm tra bất biến bảo toàn tồn kho: tồn kho giảm đi phải đúng bằng số lượng đã bán ra
      const after = await variantStock(variant.id);
      const sold = order.status === 201 ? order.body.data.items[0].quantity : 0;
      if (before.stock - after.stock !== sold) {
        failures.push({ iteration: i, sold, before, after });
      }
    }

    expect(failures).toEqual([]);
  });
});

// =============================================================================================
// Nhóm 2: Kiểm thử các trường hợp biên về giá bán và giới hạn số học tiền tệ lúc checkout
// =============================================================================================
describe('deep-test — money and price edges at checkout', () => {
  // Bối cảnh: Khách thêm 2 sản phẩm vào giỏ khi giá là 50.000đ, sau đó giá sản phẩm tăng lên 65.000đ.
  // Hành động: Khách tiến hành đặt hàng COD.
  // Mong đợi: Hệ thống tính theo giá hiện tại trong DB (65.000đ × 2 = 130.000đ), không dùng giá cũ.
  it('charges TODAY\'s price, not the price when the item was put in the cart', async () => {
    // Chuẩn bị: cho hàng vào giỏ ở giá 50.000đ rồi cập nhật giá bán mới trong DB lên 65.000đ
    const { user, variant } = await shopper(10, 2, 50_000);
    await pool.query(`UPDATE "ProductVariant" SET price = 65000 WHERE id = $1`, [
      variant.id,
    ]);

    // Gọi API đặt hàng
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );

    // Kiểm tra kết quả: đơn giá và tổng tiền đều phản ánh đúng mức giá 65.000đ mới nhất
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      subtotal: 130_000,
      grandTotal: 130_000,
    });
    expect(res.body.data.items[0]).toMatchObject({
      unitPrice: 65_000,
      lineTotal: 130_000,
    });
  });

  // Bối cảnh: Đơn giá 30.000.000đ và số lượng 99 đều hợp lệ riêng lẻ, nhưng tích (2.970.000.000đ)
  //           vượt quá giới hạn tối đa của cột INTEGER 32-bit (2.147.483.647).
  // Hành động: Khách đặt đơn COD với giỏ hàng này.
  // Mong đợi: Trả lỗi 4xx rõ ràng (không sập 500), tồn kho được rollback nguyên vẹn và không tạo đơn.
  it('an order total beyond the Int column (30.000.000₫ × 99) is refused with a clear 4xx and touches no stock', async () => {
    // Giá <= 2.147.483.647 và số lượng <= 99 đều hợp lệ từng phần, nhưng tích 2.970.000.000
    // tràn kiểu INTEGER của cột "subtotal". Khách phải nhận lỗi 4xx dễ hiểu và kho không bị trừ.
    const { user, variant } = await shopper(200, 99, 30_000_000);
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await variantStock(variant.id)).toEqual({ stock: 200, reserved: 0 });
    expect(await countRows('Order')).toBe(0);
  });

  // Bối cảnh: Khách đặt 1 sản phẩm có giá đúng bằng ngưỡng tối đa của Int 32-bit (2.147.483.647).
  // Hành động: Gửi request đặt hàng COD.
  // Mong đợi: Đơn hàng được chấp nhận thành công (HTTP 201), chứng tỏ kiểm tra biên không chặn quá tay.
  it('an order total exactly at the limit is accepted', async () => {
    const { user } = await shopper(5, 1, 2_147_483_647);
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('COD'),
    );

    expect(res.status).toBe(201);
  });
});

// =============================================================================================
// Nhóm 3: Kiểm thử worker tự động huỷ và nhả tồn kho cho đơn chuyển khoản hết hạn
// =============================================================================================
describe('deep-test — the expiry sweeper itself', () => {
  // Helper tạo nhanh 1 đơn chuyển khoản ngân hàng đang ở trạng thái PENDING_PAYMENT
  async function pendingOrder(quantity = 1) {
    const { user, variant } = await shopper(10, quantity);
    const res = await call('post', '/api/v1/orders', { token: user.token }).send(
      orderBody('BANK_TRANSFER'),
    );
    expect(res.status).toBe(201);
    return { id: res.body.data.id as string, variant };
  }

  // Helper tua ngược thời gian expiresAt về 1 phút trước để giả lập đơn đã quá hạn thanh toán
  const expire = (id: string) =>
    pool.query(
      `UPDATE "Order" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE id = $1`,
      [id],
    );

  // Bối cảnh: Trong DB có 3 đơn không được phép huỷ: đơn COD, đơn chuyển khoản đã xác nhận thanh toán,
  //           và đơn chuyển khoản mới tạo chưa hết hạn.
  // Hành động: Chạy hàm releaseExpiredOrders().
  // Mong đợi: Trả về 0 đơn bị huỷ và trạng thái của cả 3 đơn đều giữ nguyên không đổi.
  it('leaves COD orders, paid transfers and not-yet-expired transfers alone', async () => {
    // Chuẩn bị 3 loại đơn hợp lệ cần được sweeper bỏ qua
    const admin = await createAdmin();
    const cod = await shopper(10, 1);
    const codRes = await call('post', '/api/v1/orders', {
      token: cod.user.token,
    }).send(orderBody('COD'));
    const paid = await pendingOrder();
    await call('patch', `/api/v1/orders/admin/${paid.id}/confirm-payment`, {
      token: admin.token,
    });
    const fresh = await pendingOrder();

    // Chạy sweeper và xác minh không có đơn nào bị đụng tới
    expect(await releaseExpiredOrders()).toBe(0);
    expect((await orderRow(codRes.body.data.id)).orderStatus).toBe('CONFIRMED');
    expect((await orderRow(paid.id)).orderStatus).toBe('CONFIRMED');
    expect((await orderRow(fresh.id)).orderStatus).toBe('PENDING_PAYMENT');
  });

  // Bối cảnh: Một đơn chuyển khoản đã quá hạn nhưng ProductVariant tương ứng đã bị xoá khỏi DB.
  // Hành động: Chạy hàm releaseExpiredOrders().
  // Mong đợi: Worker không bị crash khi hoàn kho, vẫn đánh dấu đơn là CANCELLED / EXPIRED (trả về 1).
  it('cancels an expired order whose variant was deleted (nothing to give back, no crash)', async () => {
    // Chuẩn bị: tạo đơn chờ thanh toán, xoá trực tiếp variant gốc rồi ép đơn quá hạn
    const { id, variant } = await pendingOrder();
    await pool.query(`DELETE FROM "ProductVariant" WHERE id = $1`, [variant.id]);
    await expire(id);

    // Chạy sweeper và kiểm tra đơn vẫn được đóng sạch sẽ mà không ném lỗi
    expect(await releaseExpiredOrders()).toBe(1);
    expect(await orderRow(id)).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'EXPIRED',
    });
  });

  // Bối cảnh: Database bất ngờ lỗi (connection reset) ngay khi timer sweeper chạy truy vấn findMany.
  // Hành động: Mock prisma.order.findMany trả về lỗi, khởi động startExpiredOrderSweeper() rồi huỷ timer.
  // Mong đợi: Lỗi được ghi qua logger.error (giữ nguyên error message) và KHÔNG phát sinh unhandledRejection
  //           (nếu không bắt lỗi trong callback timer thì tiến trình Node sẽ bị crash).
  it('a database error during a sweep is logged, never thrown — a timer callback that rejects would kill the server', async () => {
    // Chuẩn bị mock: chặn logger.error để kiểm tra log, giả lập lỗi DB và lắng nghe unhandledRejection
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(prisma.order, 'findMany').mockRejectedValueOnce(
      new Error('connection reset'),
    );
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    // Khởi chạy sweeper rồi xoá interval ngay (chỉ để lượt chạy tức thì đầu tiên thực thi)
    const timer = startExpiredOrderSweeper();
    clearInterval(timer);

    // Chờ 2 nhịp event loop (setImmediate) để promise bất đồng bộ bên trong sweeper kết thúc
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    process.off('unhandledRejection', unhandled);

    // Kiểm tra kết quả: không có promise rejection nào bị thoát ra ngoài và lỗi đã được log đúng nguyên nhân
    expect(unhandled).not.toHaveBeenCalled();
    expect(
      logged.mock.calls.some(
        ([fields]) =>
          (fields as { err?: Error }).err?.message === 'connection reset',
      ),
    ).toBe(true);
  });

  // Bối cảnh: Có sẵn 1 đơn chuyển khoản quá hạn trong DB trước khi khởi động sweeper.
  // Hành động: Gọi startExpiredOrderSweeper() rồi gọi clearInterval ngay lập tức.
  // Mong đợi: Timer đã được unref() (hasRef() === false) để không chặn server tắt máy,
  //           đồng thời lượt quét đầu tiên vẫn chạy ngay và chuyển đơn sang CANCELLED.
  it('runs once immediately and does not keep the process alive on its own (timer is unref\'d)', async () => {
    // Chuẩn bị: tạo 1 đơn chờ thanh toán đã hết hạn
    const { id } = await pendingOrder();
    await expire(id);

    // Khởi động sweeper và kiểm tra timer không giữ ref event loop
    const timer = startExpiredOrderSweeper();
    clearInterval(timer);
    expect(timer.hasRef()).toBe(false);

    // Dùng expect.poll chờ lượt quét nền vừa kích hoạt cập nhật xong trạng thái đơn trong DB
    await expect
      .poll(async () => (await orderRow(id)).orderStatus, { timeout: 3000 })
      .toBe('CANCELLED');
  });

  // Bối cảnh: Tồn đọng lượng lớn (200 đơn chuyển khoản) cùng hết hạn trên cùng 1 biến thể sản phẩm.
  // Hành động: Ép toàn bộ 200 đơn quá hạn, chạy releaseExpiredOrders() hai lần liên tiếp.
  // Mong đợi: Lần 1 huỷ đủ 200 đơn và hoàn đủ 200 reserved về 0 (stock giữ nguyên 1000);
  //           lần 2 trả về 0 (đảm bảo tính idempotent, không hoàn kho trùng lặp).
  it('releases a large backlog (200 expired orders) completely and exactly once', async () => {
    // Chuẩn bị: tạo 1 variant có tồn kho 1000 và 200 khách hàng đặt 200 đơn BANK_TRANSFER (mỗi đơn giữ 1)
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      variants: [{ stock: 1000 }],
    });
    const v = product.variants[0];

    for (let i = 0; i < 200; i += 1) {
      const u = await createUser();
      await fillCart(u.id, [{ variantId: v.id, quantity: 1 }]);
      expect(
        (
          await call('post', '/api/v1/orders', { token: u.token }).send(
            orderBody('BANK_TRANSFER'),
          )
        ).status,
      ).toBe(201);
    }

    // Xác minh trước khi quét đang có đúng 200 đơn vị ở trạng thái reserved, sau đó cho tất cả quá hạn
    expect(await variantStock(v.id)).toEqual({ stock: 1000, reserved: 200 });
    await pool.query(
      `UPDATE "Order" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute'`,
    );

    // Chạy sweeper: lần đầu giải phóng đủ 200 đơn & reserved về 0; lần hai phải bằng 0 (không xử lý lại)
    expect(await releaseExpiredOrders()).toBe(200);
    expect(await variantStock(v.id)).toEqual({ stock: 1000, reserved: 0 });
    expect(await releaseExpiredOrders()).toBe(0);
  });
});

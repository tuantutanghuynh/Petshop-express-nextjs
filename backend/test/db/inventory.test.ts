// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { pool, variantStock } from './helpers/db';
import { call } from './helpers/http';
import { ITER, statusHistogram } from './helpers/concurrency';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { releaseExpiredOrders } from '../../workers/releaseExpiredOrders';

// =============================================================================================
// Bộ test Sổ cái tồn kho (Inventory Ledger — quyết định kiến trúc 2026-10-18, ADR-007)
//
// Mục tiêu & nguyên lý:
// Mọi thay đổi tồn kho vật lý đều thực hiện theo ĐỘ LỆCH (delta) và phải ghi nhận một dòng
// vào bảng "InventoryMovement" trong CÙNG transaction với lệnh cập nhật tồn kho.
//
// Đặc tả kiểm thử:
//   - Admin điều chỉnh qua `POST /api/v1/products/variants/:id/stock-movements`:
//       + `{ type: 'ADJUST', delta: ±n (≠ 0, số nguyên), reason: PURCHASE|DAMAGED|RETURN|OTHER, note? }`
//       + `{ type: 'STOCKTAKE', countedQuantity: n ≥ 0, note? }` → tự tính `delta = counted − current`
//     Tồn kho tuyệt đối không được giảm thấp hơn số lượng đang giữ chỗ cho đơn chờ thanh toán
//     (409 `STOCK_BELOW_RESERVED`).
//   - Biến động tự động: tạo sản phẩm / biến thể → `OPENING`; đặt COD hoặc xác nhận chuyển khoản
//     → `SALE` (−qty, gắn `orderId`); hủy đơn đã trừ kho → `CANCEL_RESTOCK` (+qty).
//     Giữ chỗ (reserve) hoặc nhả giữ chỗ (release hold) KHÔNG tạo biến động tồn kho vật lý.
//   - `PATCH /products/variants/:id` không còn nhận `stockQuantity` (trả 422) — vì ghi đè số tuyệt đối
//     gây lỗi lost-update (làm mất các đơn bán xảy ra giữa thời điểm đọc và ghi).
//   - `GET /api/v1/products/variants/:id/stock-movements` liệt kê lịch sử sổ cái mới nhất trước (chỉ admin).
//   - BẤT BIẾN KẾ TOÁN kiểm tra sau mỗi kịch bản: `sum(delta)` của một biến thể luôn bằng `stockQuantity`,
//     và `quantityAfter` ở mỗi dòng luôn bằng tổng cộng dồn (running total) tại thời điểm đó.
// =============================================================================================

type Movement = {
  delta: number;
  reason: string;
  quantityAfter: number;
  orderId: string | null;
  userId: string | null;
  note: string | null;
};

/**
 * Truy vấn trực tiếp toàn bộ dòng sổ cái của một biến thể theo đúng thứ tự phát sinh (`seq`).
 */
async function movements(variantId: string): Promise<Movement[]> {
  const { rows } = await pool.query<Movement>(
    `SELECT delta, reason, "quantityAfter", "orderId", "userId", note FROM "InventoryMovement"
     WHERE "variantId" = $1 ORDER BY seq`,
    [variantId],
  );
  return rows;
}

/**
 * Kiểm tra bất biến sổ cái cho một biến thể:
 * 1. Tổng tất cả `delta` trong "InventoryMovement" phải bằng đúng `stockQuantity` hiện tại.
 * 2. Cột `quantityAfter` của từng dòng phải khớp với tổng cộng dồn (window function `sum(delta) OVER (ORDER BY seq)`).
 */
async function expectLedgerMatchesStock(variantId: string) {
  const rows = await movements(variantId);
  const { stock } = await variantStock(variantId);
  const sum = rows.reduce((s, r) => s + r.delta, 0);

  expect(
    { ledgerSum: sum, stock },
    'sum of ledger deltas must equal stockQuantity',
  ).toEqual({ ledgerSum: stock, stock });

  const { rows: ordered } = await pool.query<{ ok: boolean }>(
    `SELECT bool_and(running = "quantityAfter") AS ok FROM (
       SELECT "quantityAfter", sum(delta) OVER (ORDER BY seq) AS running
       FROM "InventoryMovement" WHERE "variantId" = $1) t`,
    [variantId],
  );

  // `quantityAfter` chỉ khớp từng dòng khi các ghi nhận được tuần tự hóa đúng thứ tự commit;
  // nhờ row lock trên bản ghi biến thể, các luồng ghi đồng thời cũng phải đảm bảo bất biến này.
  expect(ordered[0].ok ?? true).toBe(true);
}

// Helper gọi API tạo biến động tồn kho (ADJUST hoặc STOCKTAKE) với quyền admin.
const adjust = (token: string, variantId: string, body: Record<string, unknown>) =>
  call('post', `/api/v1/products/variants/${variantId}/stock-movements`, { token }).send(body);

/** Tạo nhanh brand + sản phẩm có 1 biến thể với mức tồn kho khởi tạo (mặc định 10). */
async function shop(stock = 10) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock, price: 40_000 }],
  });
  return { variant: product.variants[0], product };
}

/** Tạo một người mua mới và nạp sẵn `quantity` sản phẩm thuộc `variantId` vào giỏ hàng. */
async function buyer(variantId: string, quantity = 1) {
  const u = await createUser();
  await fillCart(u.id, [{ variantId, quantity }]);
  return u;
}

// =============================================================================================
// Nhóm 1: Ghi nhận số dư đầu kỳ (OPENING) khi tạo sản phẩm hoặc thêm biến thể mới
// =============================================================================================
describe('opening balance', () => {
  // Bối cảnh: admin tạo sản phẩm mới gồm 2 biến thể (một có stockQuantity = 12, một không truyền nên mặc định 0).
  // Hành động: gọi POST /api/v1/products.
  // Kết quả: trả 201 và mỗi biến thể có đúng 1 dòng sổ cái OPENING tương ứng với userId của admin.
  it('creating a product through the API records an OPENING movement per variant, by the admin', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();

    const res = await call('post', '/api/v1/products', { token: admin.token }).send({
      categoryId: child.id,
      name: 'Hạt mèo',
      slug: 'hat-meo-opening',
      status: 'active',
      variants: [
        { sku: 'OPEN-1', price: 1000, stockQuantity: 12 },
        { sku: 'OPEN-2', price: 2000 },
      ],
    });

    expect(res.status).toBe(201);

    const [v1, v2] = res.body.data.variants as { id: string; sku: string }[];
    const byId = Object.fromEntries([
      [v1.sku, v1.id],
      [v2.sku, v2.id],
    ]);

    expect(await movements(byId['OPEN-1'])).toEqual([
      {
        delta: 12,
        reason: 'OPENING',
        quantityAfter: 12,
        orderId: null,
        userId: admin.id,
        note: null,
      },
    ]);
    expect(await movements(byId['OPEN-2'])).toEqual([
      {
        delta: 0,
        reason: 'OPENING',
        quantityAfter: 0,
        orderId: null,
        userId: admin.id,
        note: null,
      },
    ]);
  });

  // Bối cảnh: sản phẩm đã tồn tại trong cửa hàng.
  // Hành động: admin thêm một biến thể mới với stockQuantity = 7 qua POST /products/:id/variants.
  // Kết quả: trả 201 và biến thể mới có dòng OPENING +7 gắn userId của admin.
  it('adding a variant records its OPENING movement', async () => {
    const admin = await createAdmin();
    const { product } = await shop(5);

    const res = await call('post', `/api/v1/products/${product.id}/variants`, {
      token: admin.token,
    }).send({ sku: 'ADD-OPEN', price: 500, stockQuantity: 7 });

    expect(res.status).toBe(201);
    expect(await movements(res.body.data.id)).toMatchObject([
      { delta: 7, reason: 'OPENING', quantityAfter: 7, userId: admin.id },
    ]);
  });
});

// =============================================================================================
// Nhóm 2: Admin điều chỉnh tồn kho theo độ lệch (ADJUST ±delta)
// =============================================================================================
describe('admin adjustments (ADJUST by delta)', () => {
  // Bối cảnh: biến thể đang có tồn kho 10.
  // Hành động: admin nhập hàng +50 với lý do PURCHASE và ghi chú.
  // Kết quả: tồn kho tăng lên 60, dòng sổ cái ghi đủ delta, reason, userId, note và khớp tổng sổ cái.
  it('+50 for a purchase raises stock by 50 and records who, why and the note', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    const res = await adjust(admin.token, variant.id, {
      type: 'ADJUST',
      delta: 50,
      reason: 'PURCHASE',
      note: 'Nhập lô 18/10',
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ stockQuantity: 60, reservedQuantity: 0 });
    expect((await movements(variant.id)).at(-1)).toEqual({
      delta: 50,
      reason: 'PURCHASE',
      quantityAfter: 60,
      orderId: null,
      userId: admin.id,
      note: 'Nhập lô 18/10',
    });
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: biến thể đang có tồn kho 10.
  // Hành động: admin ghi nhận hư hỏng −3 (DAMAGED).
  // Kết quả: tồn kho giảm còn 7 và khớp sổ cái.
  it('−3 for damaged goods lowers stock by 3', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    expect(
      (await adjust(admin.token, variant.id, { type: 'ADJUST', delta: -3, reason: 'DAMAGED' }))
        .status,
    ).toBe(201);
    expect(await variantStock(variant.id)).toEqual({ stock: 7, reserved: 0 });
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: tồn kho là 10 nhưng đang có 6 đơn vị bị giữ chỗ bởi đơn chuyển khoản chưa xác nhận.
  // Hành động: admin thử trừ −5 (sẽ làm tồn còn 5 < 6 đang giữ chỗ).
  // Kết quả: trả 409 STOCK_BELOW_RESERVED, tồn kho giữ nguyên (10, reserved 6) và không ghi dòng sổ cái nào.
  it('cannot take stock below the units reserved for pending orders (409) and writes nothing', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);
    const u = await buyer(variant.id, 6);

    // Tạo đơn BANK_TRANSFER để giữ chỗ 6 sản phẩm.
    await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER'));
    const before = await movements(variant.id);

    // Thử trừ 5 sản phẩm (10 − 5 = 5 < 6 đang giữ chỗ) → phải bị từ chối.
    const res = await adjust(admin.token, variant.id, {
      type: 'ADJUST',
      delta: -5,
      reason: 'DAMAGED',
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STOCK_BELOW_RESERVED');
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 6 });
    expect(await movements(variant.id)).toEqual(before);
  });

  // Bối cảnh: admin gửi các payload không hợp lệ (delta = 0, số thập phân, chuỗi, số quá lớn,
  // lý do lạ, lý do dành riêng cho hệ thống như SALE, thiếu type, ghi chú quá 500 ký tự, kiểm kê âm/thiếu).
  // Hành động: gọi API stock-movements với từng payload sai.
  // Kết quả: trả 422 và tồn kho không thay đổi.
  it.each([
    ['delta 0', { type: 'ADJUST', delta: 0, reason: 'OTHER' }],
    ['decimal delta', { type: 'ADJUST', delta: 1.5, reason: 'OTHER' }],
    ['delta as text', { type: 'ADJUST', delta: 'mười', reason: 'OTHER' }],
    ['huge delta', { type: 'ADJUST', delta: 3_000_000_000, reason: 'PURCHASE' }],
    ['unknown reason', { type: 'ADJUST', delta: 1, reason: 'STOLEN_BY_CAT' }],
    ['reason reserved for the system', { type: 'ADJUST', delta: 1, reason: 'SALE' }],
    ['missing type', { delta: 1, reason: 'OTHER' }],
    ['note of 501 chars', { type: 'ADJUST', delta: 1, reason: 'OTHER', note: 'n'.repeat(501) }],
    ['negative stocktake', { type: 'STOCKTAKE', countedQuantity: -1 }],
    ['stocktake without a count', { type: 'STOCKTAKE' }],
  ])('rejects %s with 422 and changes nothing', async (_name, body) => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    const res = await adjust(admin.token, variant.id, body);

    expect(res.status).toBe(422);
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });

  // Bối cảnh: khách hàng thường thử chỉnh kho; hoặc admin gửi yêu cầu với variantId không tồn tại.
  // Hành động: lần lượt gọi API với token khách hàng và UUID rỗng của admin.
  // Kết quả: khách hàng bị chặn 403; biến thể không tồn tại trả 404 VARIANT_NOT_FOUND.
  it('customers cannot adjust stock (403); unknown variant → 404', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);
    const u = await createUser();

    expect(
      (await adjust(u.token, variant.id, { type: 'ADJUST', delta: 1, reason: 'OTHER' })).status,
    ).toBe(403);

    const missing = await adjust(admin.token, '00000000-0000-0000-0000-000000000000', {
      type: 'ADJUST',
      delta: 1,
      reason: 'OTHER',
    });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('VARIANT_NOT_FOUND');
  });
});

// =============================================================================================
// Nhóm 3: Kiểm kê kho theo số lượng đếm thực tế (STOCKTAKE)
// =============================================================================================
describe('stocktake (STOCKTAKE by counted quantity)', () => {
  // Bối cảnh: hệ thống đang ghi nhận tồn kho 10.
  // Hành động: admin kiểm kê thực tế đếm được 7.
  // Kết quả: trả 201, sổ cái ghi delta = −3 (reason: STOCKTAKE, quantityAfter: 7) và khớp tổng tồn.
  it('counting 7 where the system says 10 records −3 and sets stock to 7', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    const res = await adjust(admin.token, variant.id, {
      type: 'STOCKTAKE',
      countedQuantity: 7,
      note: 'Kiểm kê tháng 10',
    });

    expect(res.status).toBe(201);
    expect((await movements(variant.id)).at(-1)).toMatchObject({
      delta: -3,
      reason: 'STOCKTAKE',
      quantityAfter: 7,
      userId: admin.id,
    });
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: hệ thống đang ghi nhận tồn kho 10.
  // Hành động: admin kiểm kê đếm được đúng 10 (không chênh lệch).
  // Kết quả: vẫn trả 201 và ghi nhận dòng STOCKTAKE với delta = 0 để lưu vết đã kiểm kê.
  it('a count equal to the system stock is recorded as a 0 movement (the check happened)', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    expect(
      (await adjust(admin.token, variant.id, { type: 'STOCKTAKE', countedQuantity: 10 })).status,
    ).toBe(201);
    expect((await movements(variant.id)).at(-1)).toMatchObject({
      delta: 0,
      reason: 'STOCKTAKE',
      quantityAfter: 10,
    });
  });

  // Bối cảnh: tồn kho 10, đang có 4 sản phẩm bị giữ chỗ cho đơn chuyển khoản.
  // Hành động: admin gửi kết quả kiểm kê chỉ còn 3 (< 4 đang giữ chỗ).
  // Kết quả: từ chối với mã 409.
  it('a count below the reserved units is refused (409)', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);
    const u = await buyer(variant.id, 4);

    await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER'));

    expect(
      (await adjust(admin.token, variant.id, { type: 'STOCKTAKE', countedQuantity: 3 })).status,
    ).toBe(409);
  });
});

// =============================================================================================
// Nhóm 4: Biến động sổ cái tự động phát sinh từ vòng đời đơn hàng
// =============================================================================================
describe('automatic movements from orders', () => {
  // Bối cảnh: tồn kho 10, khách mua 3 sản phẩm bằng phương thức COD.
  // Hành động: khách đặt đơn COD.
  // Kết quả: ghi ngay 1 dòng SALE với delta = −3, gắn orderId của đơn vừa tạo, tồn còn 7 và khớp sổ cái.
  it('a COD checkout records SALE −qty linked to the order', async () => {
    const { variant } = await shop(10);
    const u = await buyer(variant.id, 3);

    const order = (
      await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('COD'))
    ).body.data;

    expect((await movements(variant.id)).at(-1)).toEqual({
      delta: -3,
      reason: 'SALE',
      quantityAfter: 7,
      orderId: order.id,
      userId: null,
      note: null,
    });
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: tồn kho 10, khách mua 2 sản phẩm bằng chuyển khoản ngân hàng (BANK_TRANSFER).
  // Hành động: khách đặt đơn (giữ chỗ), sau đó admin xác nhận đã nhận tiền thanh toán.
  // Kết quả: lúc mới đặt chỉ có OPENING (chưa ghi SALE); chỉ khi admin confirm-payment mới ghi SALE −2.
  it('a bank-transfer reservation is NOT a movement; confirming the payment is the SALE', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);
    const u = await buyer(variant.id, 2);

    // Bước 1: Tạo đơn chuyển khoản → chỉ giữ chỗ, sổ cái vẫn chỉ có dòng OPENING.
    const order = (
      await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER'))
    ).body.data;
    expect((await movements(variant.id)).map((m) => m.reason)).toEqual(['OPENING']);

    // Bước 2: Admin xác nhận thanh toán → lúc này mới trừ kho vật lý và ghi SALE.
    await call('patch', `/api/v1/orders/admin/${order.id}/confirm-payment`, {
      token: admin.token,
    });
    expect((await movements(variant.id)).at(-1)).toMatchObject({
      delta: -2,
      reason: 'SALE',
      quantityAfter: 8,
      orderId: order.id,
      userId: admin.id,
    });
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: tồn kho 10; có 1 đơn COD đã trừ kho (2 sản phẩm) và 1 đơn chuyển khoản mới chỉ giữ chỗ (1 sản phẩm).
  // Hành động: admin hủy cả hai đơn hàng.
  // Kết quả: đơn COD sinh dòng CANCEL_RESTOCK (+2) để hoàn kho; đơn giữ chỗ chỉ nhả hold nên không ghi thêm dòng nào.
  it('cancelling a confirmed order puts the units back as CANCEL_RESTOCK; cancelling a hold writes nothing', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    const cod = (
      await call('post', '/api/v1/orders', {
        token: (await buyer(variant.id, 2)).token,
      }).send(orderBody('COD'))
    ).body.data;
    const hold = (
      await call('post', '/api/v1/orders', {
        token: (await buyer(variant.id, 1)).token,
      }).send(orderBody('BANK_TRANSFER'))
    ).body.data;

    await call('patch', `/api/v1/orders/admin/${cod.id}/cancel`, { token: admin.token });
    await call('patch', `/api/v1/orders/admin/${hold.id}/cancel`, { token: admin.token });

    expect((await movements(variant.id)).map((m) => [m.reason, m.delta])).toEqual([
      ['OPENING', 10],
      ['SALE', -2],
      ['CANCEL_RESTOCK', 2],
    ]);
    await expectLedgerMatchesStock(variant.id);
  });

  // Bối cảnh: có 1 đơn chuyển khoản giữ chỗ đã quá hạn thanh toán (`expiresAt` ở quá khứ).
  // Hành động: chạy worker `releaseExpiredOrders()`.
  // Kết quả: worker giải phóng 1 đơn quá hạn và không ghi thêm dòng biến động nào ngoài OPENING.
  it('the expiry sweeper releases holds without writing movements', async () => {
    const { variant } = await shop(10);
    await call('post', '/api/v1/orders', {
      token: (await buyer(variant.id, 1)).token,
    }).send(orderBody('BANK_TRANSFER'));

    // Lùi thời hạn thanh toán về 1 phút trước để giả lập đơn đã hết hạn.
    await pool.query(
      `UPDATE "Order" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute'`,
    );

    expect(await releaseExpiredOrders()).toBe(1);
    expect((await movements(variant.id)).map((m) => m.reason)).toEqual(['OPENING']);
  });

  // Bối cảnh: tồn kho chỉ còn 1, nhưng khách đặt mua 5 sản phẩm bằng COD.
  // Hành động: gọi API đặt hàng.
  // Kết quả: thất bại 409 (hết hàng) và không để lại dòng sổ cái rác nào ngoài OPENING.
  it('a failed checkout (out of stock) leaves no movement behind', async () => {
    const { variant } = await shop(1);
    const u = await buyer(variant.id, 5);

    expect(
      (await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('COD'))).status,
    ).toBe(409);
    expect((await movements(variant.id)).map((m) => m.reason)).toEqual(['OPENING']);
  });
});

// =============================================================================================
// Nhóm 5: Kiểm thử đồng thời (Concurrency) — lý do cốt lõi phải thiết kế sổ cái theo delta
// =============================================================================================
describe('concurrency — the reason this design exists', () => {
  // Bối cảnh: tồn kho khởi đầu 10; lặp `ITER` vòng, mỗi vòng có 1 admin nhập hàng +50
  // chạy đồng thời (`Promise.all`) với 20 khách đặt đơn COD (mỗi khách mua 1).
  // Hành động: bắn đồng thời toàn bộ 21 request vào cùng một biến thể.
  // Kết quả: ở mọi vòng lặp, lệnh nhập +50 luôn thành công (201), tồn cuối cùng luôn đúng bằng
  // `10 + 50 - sold`, tổng delta sổ cái bằng tồn kho, và số dòng SALE bằng đúng số đơn thành công `sold`.
  it(`an admin +50 delivery racing 20 COD buyers never loses a sale or the delivery — ${ITER}x`, async () => {
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị biến thể tồn 10 và 20 người mua đã có sẵn 1 sản phẩm trong giỏ.
      const { variant } = await shop(10);
      const buyers = [];
      for (let k = 0; k < 20; k += 1)
        buyers.push(await buyer(variant.id, 1));

      // Bắn song song lệnh nhập kho +50 của admin cùng 20 yêu cầu đặt đơn COD.
      const [adj, ...orders] = await Promise.all([
        adjust(admin.token, variant.id, { type: 'ADJUST', delta: 50, reason: 'PURCHASE' }),
        ...buyers.map((b) =>
          call('post', '/api/v1/orders', { token: b.token }).send(orderBody('COD')),
        ),
      ]);

      // Đối chiếu số đơn thành công, tồn kho thực tế và tổng các dòng trong sổ cái.
      const sold = orders.filter((o) => o.status === 201).length;
      const { stock } = await variantStock(variant.id);
      const rows = await movements(variant.id);
      const sum = rows.reduce((s, r) => s + r.delta, 0);

      // Ghi nhận bất kỳ sai lệch nào (mất đơn bán, mất lô nhập, lệch sổ cái) để báo lỗi chi tiết.
      if (
        adj.status !== 201 ||
        stock !== 10 + 50 - sold ||
        sum !== stock ||
        rows.filter((r) => r.reason === 'SALE').length !== sold
      ) {
        failures.push({
          iteration: i,
          adj: adj.status,
          sold,
          stock,
          ledgerSum: sum,
          statuses: statusHistogram(orders),
        });
      }
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: lặp `ITER` vòng, tồn kho ban đầu 10; hai lệnh kiểm kê (countedQuantity = 8 và 9)
  // được gửi cùng lúc qua `Promise.all`.
  // Hành động: thực thi song song hai yêu cầu STOCKTAKE.
  // Kết quả: cả hai đều thành công (201), tồn kho cuối cùng là 8 hoặc 9 (tùy lệnh nào chạy sau),
  // và sổ cái vẫn khớp tuyệt đối với tồn kho (không sai lệch `quantityAfter`).
  it('two stocktakes submitted at once both get recorded and the ledger still explains the stock', async () => {
    const admin = await createAdmin();

    for (let i = 0; i < ITER; i += 1) {
      const { variant } = await shop(10);

      const res = await Promise.all([
        adjust(admin.token, variant.id, { type: 'STOCKTAKE', countedQuantity: 8 }),
        adjust(admin.token, variant.id, { type: 'STOCKTAKE', countedQuantity: 9 }),
      ]);

      // Cả hai lệnh kiểm kê phải được xử lý tuần tự thành công và giữ nguyên bất biến sổ cái.
      expect(statusHistogram(res)).toEqual({ 201: 2 });
      expect([8, 9]).toContain((await variantStock(variant.id)).stock);
      await expectLedgerMatchesStock(variant.id);
    }
  });
});

// =============================================================================================
// Nhóm 6: Chặn ghi đè tồn kho tuyệt đối kiểu cũ (PATCH) và truy vấn lịch sử sổ cái (GET)
// =============================================================================================
describe('legacy absolute edit and history', () => {
  // Bối cảnh: tồn kho biến thể là 10.
  // Hành động: admin gọi PATCH /products/variants/:id gửi `stockQuantity: 3`, sau đó gọi lại chỉ sửa `price`.
  // Kết quả: sửa trực tiếp `stockQuantity` bị từ chối 422 và tồn giữ nguyên 10; sửa `price` vẫn thành công 200.
  it('PATCH /products/variants/:id refuses stockQuantity (422) and leaves stock alone; price edits still work', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    // Ghi đè tồn kho trực tiếp qua PATCH phải bị chặn để tránh lỗi lost-update.
    const res = await call('patch', `/api/v1/products/variants/${variant.id}`, {
      token: admin.token,
    }).send({ stockQuantity: 3 });
    expect(res.status).toBe(422);
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });

    // Cập nhật các trường khác như giá bán vẫn hoạt động bình thường.
    const price = await call('patch', `/api/v1/products/variants/${variant.id}`, {
      token: admin.token,
    }).send({ price: 45_000 });
    expect(price.status).toBe(200);
    expect(price.body.data.price).toBe(45_000);
  });

  // Bối cảnh: biến thể có 3 biến động theo thứ tự OPENING → PURCHASE (+5) → DAMAGED (−2).
  // Hành động: admin gọi GET .../stock-movements?page=1&pageSize=2; khách thường gọi cùng endpoint.
  // Kết quả: admin nhận 2 dòng mới nhất trước (['DAMAGED', 'PURCHASE']) kèm meta total = 3; khách bị chặn 403.
  it('GET …/stock-movements lists the ledger newest first with pagination (admin only)', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    await adjust(admin.token, variant.id, { type: 'ADJUST', delta: 5, reason: 'PURCHASE' });
    await adjust(admin.token, variant.id, { type: 'ADJUST', delta: -2, reason: 'DAMAGED' });

    const res = await call(
      'get',
      `/api/v1/products/variants/${variant.id}/stock-movements?page=1&pageSize=2`,
      { token: admin.token },
    );
    expect(res.status).toBe(200);
    expect(res.body.data.map((m: Movement) => m.reason)).toEqual(['DAMAGED', 'PURCHASE']);
    expect(res.body.meta).toMatchObject({ page: 1, pageSize: 2, total: 3 });

    // Khách hàng không có quyền xem lịch sử sổ cái tồn kho.
    const u = await createUser();
    expect(
      (
        await call('get', `/api/v1/products/variants/${variant.id}/stock-movements`, {
          token: u.token,
        })
      ).status,
    ).toBe(403);
  });

  // Bối cảnh: biến thể có 1 lần nhập hàng PURCHASE và 1 đơn hàng COD (SALE).
  // Hành động: admin gọi GET .../stock-movements.
  // Kết quả: dòng SALE đính kèm `order.code` để UI liên kết trực tiếp tới trang chi tiết đơn hàng,
  // còn dòng PURCHASE có `order: null`.
  it('GET …/stock-movements carries the order code, so the history can link to the order', async () => {
    const admin = await createAdmin();
    const { variant } = await shop(10);

    await adjust(admin.token, variant.id, { type: 'ADJUST', delta: 5, reason: 'PURCHASE' });
    const u = await createUser();
    await fillCart(u.id, [{ variantId: variant.id, quantity: 1 }]);
    const order = await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('COD'));
    expect(order.status).toBe(201);

    const res = await call('get', `/api/v1/products/variants/${variant.id}/stock-movements`, {
      token: admin.token,
    });
    expect(res.body.data[0]).toMatchObject({
      reason: 'SALE',
      order: { code: order.body.data.code },
    });
    expect(res.body.data[1]).toMatchObject({
      reason: 'PURCHASE',
      order: null,
    });
  });
});

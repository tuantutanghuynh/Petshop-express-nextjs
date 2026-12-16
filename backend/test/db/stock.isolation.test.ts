// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử mức cô lập giao dịch (isolation) và tranh chấp tồn kho (race condition) ở tầng SQL (L2)
 * và kết hợp gọi API thực tế (L2/L3).
 *
 * Mục tiêu của file test:
 *  1. Điều khiển thủ công 2 kết nối PostgreSQL chạy xen kẽ từng câu lệnh SQL để tái hiện chắc chắn
 *     lỗi tranh chấp (không phụ thuộc may rủi về timing).
 *  2. Giải thích vì sao luồng đặt hàng phải dùng `UPDATE ... WHERE stock - reserved >= qty` thay vì
 *     kiểu "SELECT trước, kiểm tra trong JS rồi mới UPDATE" (dễ gây lỗi Lost Update dưới READ COMMITTED).
 *  3. Chứng minh ràng buộc ở tầng DB và API kiểm kê kho (stocktake) của admin không bao giờ để
 *     tồn kho (`stockQuantity`) nhỏ hơn số lượng khách đã giữ chỗ (`reservedQuantity`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { pool, variantStock } from './helpers/db';
import { call } from './helpers/http';
import { ITER, isBlocked } from './helpers/concurrency';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';

// Danh sách các kết nối PostgreSQL đang mở trong mỗi test để đảm bảo luôn được dọn dẹp ở afterEach.
const clients: PoolClient[] = [];

// Mở 2 kết nối PostgreSQL riêng biệt để giả lập 2 giao dịch chạy song song từng bước một.
async function twoClients(): Promise<[PoolClient, PoolClient]> {
  const a = await pool.connect();
  const b = await pool.connect();
  clients.push(a, b);
  return [a, b];
}

// Luôn ROLLBACK và trả lại kết nối về pool sau mỗi test (kể cả khi assertion thất bại),
// tránh việc transaction còn treo giữ row lock khiến lệnh TRUNCATE của test sau bị treo vô hạn.
afterEach(async () => {
  for (const c of clients.splice(0)) {
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
});

// Helper tạo nhanh 1 biến thể sản phẩm với số lượng tồn kho ban đầu cho trước.
async function variantWithStock(stock: number) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, { variants: [{ stock }] });
  return product.variants[0];
}

// Nhóm kiểm thử L2: giải thích và chứng minh lý do thiết kế câu lệnh SQL trừ/giữ tồn kho khi checkout.
describe('L2 — why the checkout SQL looks the way it does', () => {
  // Bối cảnh: biến thể có tồn kho = 10, 2 giao dịch A và B cùng đọc trước rồi mới tính và ghi đè trong JS
  // → Hành động: cả A và B cùng trừ 1 dựa trên giá trị 10 đã đọc ban đầu
  // → Kết quả mong đợi: tồn kho cuối cùng là 9 thay vì 8 (chứng minh lỗi Lost Update dưới READ COMMITTED).
  it('NAIVE read-modify-write loses an update under READ COMMITTED (demonstration)', async () => {
    // Đây KHÔNG phải code ứng dụng, mà là mẫu code sai được mô phỏng thủ công để thấy rõ lỗi của PostgreSQL.
    const v = await variantWithStock(10);
    const [a, b] = await twoClients();
    const read = async (c: PoolClient) =>
      (
        await c.query<{ s: number }>(
          `SELECT "stockQuantity" AS s FROM "ProductVariant" WHERE id = $1`,
          [v.id],
        )
      ).rows[0].s;

    // Bắt đầu đồng thời 2 transaction: cả A và B đều đọc thấy stock = 10 vì A chưa ghi
    await a.query('BEGIN');
    await b.query('BEGIN');
    const seenByA = await read(a); // 10
    const seenByB = await read(b); // 10 — A chưa ghi dữ liệu mới

    // A trừ 1 (ghi 9) và commit thành công
    await a.query(`UPDATE "ProductVariant" SET "stockQuantity" = $1 WHERE id = $2`, [
      seenByA - 1,
      v.id,
    ]);
    await a.query('COMMIT');

    // B ghi giá trị tính từ dữ liệu cũ (10 - 1 = 9), ghi đè mất lượt trừ của A
    await b.query(`UPDATE "ProductVariant" SET "stockQuantity" = $1 WHERE id = $2`, [
      seenByB - 1,
      v.id,
    ]);
    await b.query('COMMIT');

    // Kiểm tra kết quả: bán 2 sản phẩm nhưng kho chỉ giảm 1 (lỗi Lost Update)
    expect((await variantStock(v.id)).stock).toBe(9);
  });

  // Bối cảnh: biến thể chỉ còn đúng 1 sản phẩm, 2 giao dịch cùng dùng `UPDATE ... WHERE stock - reserved >= 1`
  // → Hành động: A trừ trước (chưa commit), B gọi UPDATE cùng dòng đó → A commit
  // → Kết quả mong đợi: B phải chờ khóa dòng (blocked), sau khi A commit thì B đánh giá lại WHERE thất bại (rowCount = 0), kho còn 0.
  it('the app pattern (conditional UPDATE) makes the second writer WAIT and re-check the condition', async () => {
    // Chuẩn bị biến thể có 1 sản phẩm và hàm SQL trừ kho có điều kiện giống logic app
    const v = await variantWithStock(1);
    const [a, b] = await twoClients();
    const claim = (c: PoolClient) =>
      c.query(
        `UPDATE "ProductVariant" SET "stockQuantity" = "stockQuantity" - 1
         WHERE id = $1 AND "stockQuantity" - "reservedQuantity" >= 1`,
        [v.id],
      );

    // A chiếm sản phẩm cuối cùng và đang giữ khóa dòng (row lock)
    await a.query('BEGIN');
    await b.query('BEGIN');
    expect((await claim(a)).rowCount).toBe(1);

    // B chạy UPDATE trên cùng dòng: phải bị chặn chờ A thay vì đọc giá trị cũ là 1
    const pB = claim(b);
    expect(await isBlocked(pB)).toBe(true);

    // Khi A commit, PostgreSQL tự kiểm tra lại mệnh đề WHERE của B trên dòng mới: 0 >= 1 là sai → không cập nhật dòng nào
    await a.query('COMMIT');
    expect((await pB).rowCount).toBe(0);
    await b.query('COMMIT');
    expect((await variantStock(v.id)).stock).toBe(0);
  });

  // Bối cảnh: biến thể còn 1 sản phẩm, A giữ chỗ trước rồi gặp lỗi phải ROLLBACK, B đang chờ giữ chỗ cùng sản phẩm đó
  // → Hành động: A chạy `ROLLBACK` khi B đang bị chặn trên row lock
  // → Kết quả mong đợi: B tự động được chạy tiếp và giữ chỗ thành công (rowCount = 1, reserved = 1).
  it('a rolled-back claim gives the unit back to the waiting transaction', async () => {
    const v = await variantWithStock(1);
    const [a, b] = await twoClients();
    const claim = (c: PoolClient) =>
      c.query(
        `UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" + 1
         WHERE id = $1 AND "stockQuantity" - "reservedQuantity" >= 1`,
        [v.id],
      );

    // A giữ chỗ sản phẩm cuối; B đến sau bị chặn chờ khóa dòng của A
    await a.query('BEGIN');
    await b.query('BEGIN');
    expect((await claim(a)).rowCount).toBe(1);
    const pB = claim(b);
    expect(await isBlocked(pB)).toBe(true);

    // A hủy giao dịch (ví dụ 1 mặt hàng khác trong đơn hết hàng) → nhả khóa và trả lại hàng cho B
    await a.query('ROLLBACK');
    expect((await pB).rowCount).toBe(1);
    await b.query('COMMIT');

    // Kiểm tra kết quả: stock vẫn là 1 và B giữ chỗ thành công 1 đơn vị
    expect(await variantStock(v.id)).toEqual({ stock: 1, reserved: 1 });
  });

  // Bối cảnh: có ràng buộc CHECK ở tầng DB ngăn số lượng giữ chỗ bị âm (lớp phòng thủ cuối cùng)
  // → Hành động: thử UPDATE trực tiếp `reservedQuantity = -1` vào bảng `ProductVariant`
  // → Kết quả mong đợi: PostgreSQL từ chối với mã lỗi vi phạm CHECK constraint (`23514`).
  it('there is no CHECK constraint keeping stock / reservation non-negative (missing safety net)', async () => {
    // Lớp bảo vệ cuối cùng ở tầng DB: ngay cả khi code ứng dụng có race condition, DB vẫn phải chặn giá trị âm.
    const v = await variantWithStock(1);
    const attempt = pool.query(
      `UPDATE "ProductVariant" SET "reservedQuantity" = -1 WHERE id = $1`,
      [v.id],
    );
    await expect(
      attempt,
      'expected a CHECK ("reservedQuantity" >= 0) violation (23514)',
    ).rejects.toMatchObject({
      code: '23514',
    });
  });
});

// Nhóm kiểm thử L2/L3: kiểm tra cuộc đua giữa admin kiểm kê tồn kho (POST .../stock-movements với STOCKTAKE)
// và khách hàng đặt hàng giữ chỗ cùng lúc. Bất biến bắt buộc: `stock` không bao giờ được nhỏ hơn `reserved`.
describe('L2/L3 — admin stock edit racing checkouts (stocktake)', () => {
  // Bối cảnh: biến thể có stock = 5, 4 khách mỗi người có 1 sản phẩm trong giỏ, admin muốn kiểm kê giảm stock xuống 2
  // → Hành động: bắn đồng thời 1 request kiểm kê và 4 request đặt hàng BANK_TRANSFER bằng `Promise.all`, lặp `ITER` lần
  // → Kết quả mong đợi: không có lần lặp nào kết thúc với trạng thái vi phạm `stock < reserved`.
  it(`setting stock while customers reserve never leaves stock below the reservation (I2) — ${ITER}x`, async () => {
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị kho 5 sản phẩm và 4 khách hàng đã thêm hàng vào giỏ
      const v = await variantWithStock(5);
      const buyers = [];
      for (let k = 0; k < 4; k += 1) {
        const u = await createUser();
        await fillCart(u.id, [{ variantId: v.id, quantity: 1 }]);
        buyers.push(u);
      }

      // Chạy song song: admin kiểm kê về 2 cùng lúc với 4 khách tạo đơn chuyển khoản (giữ chỗ tồn kho)
      const [edit] = await Promise.all([
        call('post', `/api/v1/products/variants/${v.id}/stock-movements`, {
          token: admin.token,
        }).send({ type: 'STOCKTAKE', countedQuantity: 2 }),
        ...buyers.map((u) =>
          call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER')),
        ),
      ]);

      // Kiểm tra bất biến I2 sau mỗi vòng đua: tồn kho không được thấp hơn số lượng đã giữ chỗ
      const { stock, reserved } = await variantStock(v.id);
      if (stock < reserved) {
        failures.push({ iteration: i, stock, reserved, edit: edit.status });
      }
    }

    expect(failures, 'stock set below units already reserved for customers').toEqual([]);
  });

  // Bối cảnh: cố tình giữ mở transaction đặt hàng đã cộng `reservedQuantity` thêm 4 (chưa commit) trên biến thể stock = 5
  // → Hành động: admin gọi API kiểm kê đặt `countedQuantity = 2` (sẽ phải chờ khóa dòng), sau đó transaction đặt hàng commit
  // → Kết quả mong đợi: API kiểm kê phát hiện `2 < 4` nên từ chối bằng HTTP 409; kho giữ nguyên stock = 5, reserved = 4.
  it('deterministic replay: a stocktake that starts while a checkout transaction is open never writes stock < reserved', async () => {
    // Tái hiện có chủ đích khoảng hở vài mili-giây mà bài test ngẫu nhiên bên trên ít khi trúng:
    //  1. Client A mô phỏng checkout chuyển khoản đang mở: tăng reserved lên 4 nhưng chưa COMMIT.
    //  2. Request kiểm kê của admin phải bị chặn chờ khóa dòng của A (do khóa hàng FOR UPDATE / cập nhật có điều kiện).
    //  3. Sau khi A COMMIT (reserved = 4), kiểm kê đọc thấy dữ liệu mới và từ chối vì 2 < 4.
    const admin = await createAdmin();
    const v = await variantWithStock(5);
    const [a] = await twoClients();

    // Bước 1: mở transaction đặt hàng giữ chỗ 4 sản phẩm (giữ khóa dòng, chưa commit)
    await a.query('BEGIN');
    await a.query(
      `UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" + 4 WHERE id = $1`,
      [v.id],
    );

    // Bước 2: admin gửi yêu cầu kiểm kê xuống 2; yêu cầu này phải bị chặn chờ giao dịch A hoàn tất
    const edit = call('post', `/api/v1/products/variants/${v.id}/stock-movements`, {
      token: admin.token,
    })
      .send({ type: 'STOCKTAKE', countedQuantity: 2 })
      .then((r) => r);
    expect(await isBlocked(edit, 500)).toBe(true);

    // Bước 3: cho giao dịch A commit rồi chờ kết quả API kiểm kê của admin
    await a.query('COMMIT');
    const res = await edit;

    // Kiểm tra kết quả: API phải trả về 409 (STOCK_BELOW_RESERVED) và giữ nguyên stock = 5, reserved = 4
    const { stock, reserved } = await variantStock(v.id);
    expect({ status: res.status, stock, reserved }).toEqual({
      status: 409,
      stock: 5,
      reserved: 4,
    });
  });
});

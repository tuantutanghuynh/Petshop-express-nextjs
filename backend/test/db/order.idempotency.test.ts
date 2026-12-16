// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { countRows, variantStock } from './helpers/db';
import { call } from './helpers/http';
import { ITER, statusHistogram } from './helpers/concurrency';
import {
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';

// =============================================================================================
// Bộ test tính năng đặt hàng chống trùng lặp (Idempotency) qua header `Idempotency-Key`.
//
// Tại sao cần kiểm tra?
// Khi người dùng bấm đúp nút "Đặt hàng" hoặc mạng chập chờn khiến client gửi lại request nhiều
// lần, hệ thống không được tạo ra 2 đơn hàng giống nhau hay trừ kho 2 lần.
//
// Quy ước hành vi cần đảm bảo:
// - Header `Idempotency-Key` là tùy chọn, dài 8–100 ký tự thuộc tập [A-Za-z0-9_-].
// - Request đầu tiên với 1 key hợp lệ sẽ tạo đơn mới và trả về 201.
// - Mọi request gửi lại sau đó với CÙNG key từ CÙNG user sẽ trả về 200 kèm đúng đơn hàng cũ,
//   không tạo đơn mới và không đụng vào tồn kho hay giỏ hàng mới.
// - Key được cô lập theo từng user: hai user khác nhau dùng cùng 1 key là hai lần đặt độc lập.
// - Nếu không gửi header này thì giữ nguyên hành vi cũ (gọi lại sau khi đặt xong -> 422 CART_EMPTY).
// =============================================================================================

// Helper tạo nhanh 1 người mua với sản phẩm giá 60.000đ và số lượng hàng sẵn trong giỏ.
async function shopper(stock = 10, quantity = 1) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock, price: 60_000 }],
  });
  const user = await createUser();

  await fillCart(user.id, [{ variantId: product.variants[0].id, quantity }]);

  return { user, variant: product.variants[0] };
}

// Helper gửi POST /api/v1/orders, tự gắn header Idempotency-Key nếu có truyền `key`.
const checkout = (
  token: string,
  key?: string,
  method: 'COD' | 'BANK_TRANSFER' = 'COD',
) => {
  const req = call('post', '/api/v1/orders', { token });
  return (key ? req.set('Idempotency-Key', key) : req).send(orderBody(method));
};

// Nhóm test kiểm tra toàn bộ cơ chế Idempotency-Key trên API POST /orders:
// race condition khi double click / retry storm, replay tuần tự, cô lập theo user và validation key.
describe('Idempotency-Key on POST /orders', () => {
  // Bối cảnh: Lặp lại nhiều vòng (ITER lần), mỗi vòng có 1 user với giỏ hàng 1 sản phẩm (tồn kho = 10).
  // Hành động: Bắn đồng thời 2 request checkout có CÙNG Idempotency-Key bằng Promise.all (mô phỏng bấm đúp).
  // Kết quả: Trong mọi vòng lặp, chỉ tạo đúng 1 đơn hàng, tồn kho chỉ trừ 1 (còn 9),
  // 1 request nhận 201 (tạo mới) và 1 request chờ khóa giỏ rồi nhận 200 (trả lại cùng đơn hàng đó).
  it(`a double click with the same key yields ONE order and BOTH responses carry it — ${ITER}x`, async () => {
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị user mới và key riêng cho vòng lặp hiện tại
      const { user, variant } = await shopper(10, 1);
      const key = `checkout-attempt-${i}`;

      // Gửi 2 request song song cùng lúc để kiểm tra xử lý tranh chấp (race condition)
      const responses = await Promise.all([
        checkout(user.token, key),
        checkout(user.token, key),
      ]);

      // Thu thập tập orderId, thống kê status HTTP, số dòng Order trong DB và tồn kho còn lại
      const ids = new Set(responses.map((r) => r.body.data?.id));
      const hist = statusHistogram(responses);
      const orders = await countRows('Order', `"userId" = $1`, [user.id]);
      const { stock } = await variantStock(variant.id);

      // Một request tạo đơn (201), request còn lại đợi khóa giỏ hàng rồi replay lại đúng đơn đó (200)
      if (
        ids.size !== 1 ||
        ids.has(undefined) ||
        hist[201] !== 1 ||
        hist[200] !== 1 ||
        orders !== 1 ||
        stock !== 9
      ) {
        failures.push({
          iteration: i,
          hist,
          distinctOrderIds: ids.size,
          orders,
          stock,
        });
      }
    }

    // Không được có bất kỳ vòng lặp nào vi phạm bất biến
    expect(failures).toEqual([]);
  });

  // Bối cảnh: User có 2 sản phẩm trong giỏ (tồn kho = 10).
  // Hành động: Bắn đồng thời 5 request checkout với cùng 1 Idempotency-Key bằng Promise.all (mô phỏng bão retry).
  // Kết quả: Cả 5 response đều thành công (200 hoặc 201) và trả cùng 1 mã đơn, chỉ tạo 1 đơn và trừ đúng 2 tồn kho (còn 8).
  it('a retry storm (5 submits, same key) returns the same order five times', async () => {
    const { user, variant } = await shopper(10, 2);

    // Tạo mảng 5 lời gọi API đồng thời với cùng một key
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => checkout(user.token, 'storm-key-0001')),
    );

    expect(responses.every((r) => r.status === 200 || r.status === 201)).toBe(
      true,
    );
    expect(new Set(responses.map((r) => r.body.data.code)).size).toBe(1);
    expect(await countRows('Order')).toBe(1);
    expect(await variantStock(variant.id)).toEqual({ stock: 8, reserved: 0 });
  });

  // Bối cảnh: User đã đặt đơn thành công trước đó với key 'late-retry-key'.
  // Hành động: Gửi lại request lần 2 tuần tự (như client retry sau khi mất mạng) với đúng key đó.
  // Kết quả: Lần 1 trả 201, lần 2 trả 200 với đầy đủ thông tin id, code và grandTotal của đơn gốc.
  it('a retry long after success (same key) answers 200 with the original order', async () => {
    const { user } = await shopper();

    const first = await checkout(user.token, 'late-retry-key');
    const again = await checkout(user.token, 'late-retry-key');

    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({
      id: first.body.data.id,
      code: first.body.data.code,
      grandTotal: 60_000,
    });
  });

  // Bối cảnh: User đặt đơn chuyển khoản (BANK_TRANSFER) 3 sản phẩm (tồn kho = 10, giữ chỗ 3).
  // Hành động: Gửi lại request lần 2 với cùng Idempotency-Key.
  // Kết quả: Trả về 200 và số lượng giữ chỗ (reserved) vẫn là 3, không bị giữ chỗ đúp thành 6.
  it('a bank-transfer replay does not reserve the stock a second time', async () => {
    const { user, variant } = await shopper(10, 3);

    await checkout(user.token, 'transfer-key-01', 'BANK_TRANSFER');
    const replay = await checkout(user.token, 'transfer-key-01', 'BANK_TRANSFER');

    expect(replay.status).toBe(200);
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 3 });
  });

  // Bối cảnh: User đã đặt hàng thành công với key 'first-attempt' (giỏ hàng đã được dọn sạch).
  // Hành động: User gửi request tiếp theo với một key MỚI ('second-attempt').
  // Kết quả: Được coi là lượt đặt hàng mới nên bị từ chối với 422 CART_EMPTY vì giỏ đang trống.
  it('a NEW key after a successful checkout is a new attempt: empty cart → 422 CART_EMPTY', async () => {
    const { user } = await shopper();

    expect((await checkout(user.token, 'first-attempt')).status).toBe(201);

    const second = await checkout(user.token, 'second-attempt');
    expect(second.status).toBe(422);
    expect(second.body.error.code).toBe('CART_EMPTY');
  });

  // Bối cảnh: User đặt đơn 1 thành công với key 'reused-key-001', sau đó lại thêm 4 sản phẩm mới vào giỏ.
  // Hành động: User gửi checkout nhưng dùng lại key cũ 'reused-key-001'.
  // Kết quả: Trả về 200 kèm đơn hàng CŨ, không tạo đơn mới, 4 sản phẩm trong giỏ mới vẫn còn nguyên và tồn kho không bị trừ thêm.
  it('reusing a key with a refilled cart returns the OLD order and leaves the new cart untouched', async () => {
    // Đặt đơn đầu tiên (tồn kho từ 10 giảm còn 9)
    const { user, variant } = await shopper(10, 1);
    const first = await checkout(user.token, 'reused-key-001');

    // Thêm 4 sản phẩm mới vào giỏ hàng
    await fillCart(user.id, [{ variantId: variant.id, quantity: 4 }]);

    // Gọi lại checkout với key đã dùng trước đó
    const reused = await checkout(user.token, 'reused-key-001');

    expect(reused.status).toBe(200);
    expect(reused.body.data.id).toBe(first.body.data.id);
    expect(await countRows('Order')).toBe(1);
    expect(await countRows('CartItem')).toBe(1); // 4 sản phẩm mới thêm vẫn nằm nguyên trong giỏ hàng
    expect(await variantStock(variant.id)).toEqual({ stock: 9, reserved: 0 });
  });

  // Bối cảnh: Hai user A và B đều có hàng trong giỏ và cùng sử dụng một chuỗi Idempotency-Key giống hệt nhau.
  // Hành động: User A checkout trước, sau đó user B checkout với cùng key 'shared-key-123'.
  // Kết quả: Cả hai đều tạo được đơn riêng (201), orderId khác nhau và user B tuyệt đối không thấy đơn của user A.
  it("another user's identical key is a separate attempt and never exposes the first user's order", async () => {
    const a = await shopper();
    const b = await createUser();
    await fillCart(b.id, [{ variantId: a.variant.id, quantity: 1 }]);

    const orderA = await checkout(a.user.token, 'shared-key-123');
    const orderB = await checkout(b.token, 'shared-key-123');

    expect(orderA.status).toBe(201);
    expect(orderB.status).toBe(201);
    expect(orderB.body.data.id).not.toBe(orderA.body.data.id);
    expect(orderB.body.data.userId).toBe(b.id);
  });

  // Bối cảnh: User có hàng trong giỏ nhưng gửi header Idempotency-Key sai định dạng
  // (quá ngắn < 8 ký tự, quá dài > 100 ký tự, chứa dấu cách, hoặc chứa ký tự SQL injection).
  // Hành động: Gửi POST /orders với từng key không hợp lệ.
  // Kết quả: Trả về 422, không tạo đơn nào và tồn kho giữ nguyên.
  it.each([
    ['too short', 'abc'],
    ['too long', 'k'.repeat(101)],
    ['with spaces', 'has spaces here'],
    ['with SQL', "x' OR 1=1 --"],
  ])(
    'rejects a key that is %s with 422 and creates nothing',
    async (_name, key) => {
      const { user, variant } = await shopper();

      const res = await checkout(user.token, key);

      expect(res.status).toBe(422);
      expect(await countRows('Order')).toBe(0);
      expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
    },
  );

  // Bối cảnh: User đặt hàng KHÔNG gửi kèm header Idempotency-Key.
  // Hành động: Gửi checkout lần 1 rồi gửi tiếp lần 2.
  // Kết quả: Lần 1 tạo đơn thành công (201), lần 2 vẫn giữ hành vi cũ là báo lỗi CART_EMPTY (422).
  it('without a key the old behaviour holds: the repeat after success is 422 CART_EMPTY', async () => {
    const { user } = await shopper();

    expect((await checkout(user.token)).status).toBe(201);
    expect((await checkout(user.token)).body.error.code).toBe('CART_EMPTY');
  });
});

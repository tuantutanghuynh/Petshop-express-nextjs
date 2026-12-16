// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { pool, orderRow, variantStock } from './helpers/db';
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

// =============================================================================================
// Kiểm thử API cập nhật trạng thái xử lý đơn hàng: PATCH /api/v1/orders/admin/:id/status
// (bao phủ từ luồng chính, máy trạng thái, validation, phân quyền đến tranh chấp đồng thời).
//
// Quy tắc nghiệp vụ (constants/order.ts ORDER_TRANSITIONS + quyết định 2026-10-18):
//   - Body `{ status }` chỉ chấp nhận `PROCESSING` hoặc `COMPLETED`; các trạng thái
//     `CONFIRMED` / `CANCELLED` / `PENDING_PAYMENT` có endpoint riêng (confirm-payment, cancel)
//     nên bị từ chối tại đây với mã 422;
//   - Luồng hợp lệ duy nhất: `CONFIRMED → PROCESSING → COMPLETED`; mọi bước nhảy khác trả về
//     409 `INVALID_STATE_TRANSITION`;
//   - Hoàn tất đơn COD nghĩa là shipper đã thu tiền: `paymentStatus` tự đổi thành `PAID` và
//     ghi nhận `paidAt`; đơn chuyển khoản đã `PAID` từ trước nên giữ nguyên `paidAt` ban đầu;
//   - Quá trình giao/hoàn tất không bao giờ động vào tồn kho (tồn kho đã trừ lúc xác nhận đơn);
//   - Khi 2 admin bấm đồng thời: đúng 1 người thắng (200), người kia nhận 409;
//   - Chỉ admin được phép gọi (khách hàng nhận 403), và chỉ thao tác được trên đơn thuộc
//     thương hiệu gửi trong header `X-Brand-Slug` (khác thương hiệu trả 404).
// =============================================================================================

/**
 * Helper tạo nhanh một đơn hàng COD hợp lệ (tự động ở trạng thái `CONFIRMED`)
 * với sản phẩm có tồn kho 10, số lượng mua 2.
 */
async function codOrder() {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock: 10, price: 80_000 }],
  });
  const user = await createUser();
  await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 2 }]);

  const res = await call('post', '/api/v1/orders', { token: user.token }).send(
    orderBody('COD'),
  );
  expect(res.status).toBe(201);

  return { id: res.body.data.id as string, variant: product.variants[0], user };
}

/**
 * Helper gửi yêu cầu PATCH cập nhật trạng thái đơn hàng cho admin.
 */
const setStatus = (token: string, id: string, status: unknown, brand?: string) =>
  call('patch', `/api/v1/orders/admin/${id}/status`, { token, brand }).send({
    status,
  });

// Nhóm kịch bản luồng chính (happy path): chuyển trạng thái hợp lệ cho đơn COD và chuyển khoản
describe('happy path', () => {
  // Bối cảnh: một đơn hàng COD mới đặt (đang ở trạng thái CONFIRMED, chưa thanh toán).
  // Hành động: admin chuyển đơn sang PROCESSING rồi tiếp tục chuyển sang COMPLETED.
  // Kết quả: ở PROCESSING đơn vẫn UNPAID; khi COMPLETED đơn tự chuyển sang PAID, có `paidAt`,
  // giữ đủ danh sách sản phẩm và tồn kho không thay đổi.
  it('CONFIRMED → PROCESSING → COMPLETED, and a completed COD order is marked paid', async () => {
    // Chuẩn bị admin, đơn COD và ghi nhận tồn kho ban đầu
    const admin = await createAdmin();
    const { id, variant } = await codOrder();
    const stockBefore = await variantStock(variant.id);

    // Bước 1: chuyển sang PROCESSING (đang giao) → đơn COD vẫn chưa thu tiền (UNPAID)
    const processing = await setStatus(admin.token, id, 'PROCESSING');
    expect(processing.status).toBe(200);
    expect(processing.body.data).toMatchObject({
      orderStatus: 'PROCESSING',
      paymentStatus: 'UNPAID',
    });

    // Bước 2: chuyển sang COMPLETED (hoàn tất) → tự đánh dấu đã thanh toán (PAID) và gán paidAt
    const completed = await setStatus(admin.token, id, 'COMPLETED');
    expect(completed.status).toBe(200);
    expect(completed.body.data).toMatchObject({
      orderStatus: 'COMPLETED',
      paymentStatus: 'PAID',
    });
    expect(completed.body.data.paidAt).not.toBeNull();
    expect(completed.body.data.items).toHaveLength(1);

    // Kiểm tra bất biến: quá trình xử lý/giao hàng không bao giờ thay đổi tồn kho
    expect(await variantStock(variant.id)).toEqual(stockBefore);
  });

  // Bối cảnh: một đơn hàng thanh toán chuyển khoản đã được admin xác nhận thanh toán trước đó.
  // Hành động: lần lượt chuyển trạng thái đơn qua PROCESSING rồi COMPLETED.
  // Kết quả: trạng thái cuối là COMPLETED + PAID và thời điểm `paidAt` ban đầu được giữ nguyên,
  // không bị ghi đè bởi thời điểm hoàn tất đơn.
  it('a bank-transfer order keeps the paidAt of its payment when completed', async () => {
    // Chuẩn bị dữ liệu và đặt đơn hàng BANK_TRANSFER
    const admin = await createAdmin();
    const { child } = await createBrand();
    const product = await createProduct(child.id, { variants: [{ stock: 5 }] });
    const user = await createUser();
    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);
    const id = (
      await call('post', '/api/v1/orders', { token: user.token }).send(
        orderBody('BANK_TRANSFER'),
      )
    ).body.data.id;

    // Xác nhận thanh toán và đọc `paidAt` qua API giống ứng dụng thực tế:
    // cột DB là `timestamp without time zone` nên đọc trực tiếp bằng node-pg có thể bị lệch múi giờ.
    const confirmed = await call(
      'patch',
      `/api/v1/orders/admin/${id}/confirm-payment`,
      { token: admin.token },
    );
    const paidAt = confirmed.body.data.paidAt as string;

    // Chuyển đơn qua các bước giao hàng đến hoàn tất
    await setStatus(admin.token, id, 'PROCESSING');
    const done = await setStatus(admin.token, id, 'COMPLETED');

    // Xác minh đơn hoàn tất vẫn giữ nguyên `paidAt` lúc xác nhận chuyển khoản
    expect(done.body.data).toMatchObject({
      orderStatus: 'COMPLETED',
      paymentStatus: 'PAID',
    });
    expect(done.body.data.paidAt).toBe(paidAt);
  });
});

// Nhóm kịch bản kiểm thử máy trạng thái (state machine): chặn mọi chuyển đổi trái quy tắc
describe('state machine', () => {
  // Bối cảnh: đơn COD đang ở CONFIRMED.
  // Hành động: cố gắng nhảy cóc thẳng sang COMPLETED (bỏ qua PROCESSING).
  // Kết quả: từ chối bằng 409 `INVALID_STATE_TRANSITION` và đơn vẫn giữ nguyên CONFIRMED.
  it('skipping PROCESSING (CONFIRMED → COMPLETED) is refused with 409', async () => {
    const admin = await createAdmin();
    const { id } = await codOrder();

    const res = await setStatus(admin.token, id, 'COMPLETED');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await orderRow(id)).orderStatus).toBe('CONFIRMED');
  });

  // Bối cảnh: đơn chuyển khoản mới tạo, chưa thanh toán (đang ở PENDING_PAYMENT).
  // Hành động: admin cố chuyển sang PROCESSING để giao hàng.
  // Kết quả: bị từ chối với mã 409 vì đơn chưa được xác nhận thanh toán.
  it('an unpaid bank transfer (PENDING_PAYMENT) cannot be shipped', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const product = await createProduct(child.id, { variants: [{ stock: 5 }] });
    const user = await createUser();
    await fillCart(user.id, [{ variantId: product.variants[0].id, quantity: 1 }]);
    const id = (
      await call('post', '/api/v1/orders', { token: user.token }).send(
        orderBody('BANK_TRANSFER'),
      )
    ).body.data.id;

    expect((await setStatus(admin.token, id, 'PROCESSING')).status).toBe(409);
  });

  // Bối cảnh: một đơn đã bị hủy (CANCELLED) và một đơn đã hoàn tất (COMPLETED).
  // Hành động: thử chuyển cả hai đơn về PROCESSING.
  // Kết quả: đều bị từ chối bằng mã 409 vì đây là các trạng thái kết thúc (terminal).
  it('a cancelled or completed order is terminal', async () => {
    const admin = await createAdmin();

    // Trường hợp 1: đơn đã hủy không thể chuyển sang đang giao
    const cancelled = await codOrder();
    await call('patch', `/api/v1/orders/admin/${cancelled.id}/cancel`, {
      token: admin.token,
    });
    expect((await setStatus(admin.token, cancelled.id, 'PROCESSING')).status).toBe(
      409,
    );

    // Trường hợp 2: đơn đã hoàn tất không thể quay lại đang giao
    const done = await codOrder();
    await setStatus(admin.token, done.id, 'PROCESSING');
    await setStatus(admin.token, done.id, 'COMPLETED');
    expect((await setStatus(admin.token, done.id, 'PROCESSING')).status).toBe(409);
  });

  // Bối cảnh: đơn đã ở trạng thái PROCESSING.
  // Hành động: tiếp tục gửi yêu cầu chuyển sang PROCESSING lần nữa.
  // Kết quả: trả về 409 (không âm thầm báo thành công 200).
  it('setting the status it already has is a 409, not a silent success', async () => {
    const admin = await createAdmin();
    const { id } = await codOrder();
    await setStatus(admin.token, id, 'PROCESSING');

    expect((await setStatus(admin.token, id, 'PROCESSING')).status).toBe(409);
  });
});

// Nhóm kịch bản kiểm thử validation đầu vào, xác thực, phân quyền và cô lập thương hiệu
describe('input and access', () => {
  // Bối cảnh: đơn COD ở trạng thái CONFIRMED.
  // Hành động: gửi các giá trị `status` không thuộc danh sách cho phép (trạng thái có
  // endpoint riêng, chuỗi sai, rỗng, null, mảng hoặc object).
  // Kết quả: trả về 422 `VALIDATION_ERROR` và trạng thái đơn trong DB không bị thay đổi.
  it.each([
    ['CANCELLED'],
    ['CONFIRMED'],
    ['PENDING_PAYMENT'],
    ['shipped'],
    [''],
    [null],
    [['PROCESSING']],
    [{ status: 'PROCESSING' }],
  ])('rejects status %j with 422 VALIDATION_ERROR', async (status) => {
    const admin = await createAdmin();
    const { id } = await codOrder();

    const res = await setStatus(admin.token, id, status);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await orderRow(id)).orderStatus).toBe('CONFIRMED');
  });

  // Bối cảnh: người dùng thường (kể cả chính chủ đơn hàng).
  // Hành động: gọi API đổi trạng thái đơn của admin.
  // Kết quả: bị chặn với mã 403 Forbidden.
  it('a customer — even the order owner — gets 403', async () => {
    const { id, user } = await codOrder();

    expect((await setStatus(user.token, id, 'PROCESSING')).status).toBe(403);
  });

  // Bối cảnh: yêu cầu không đính kèm token đăng nhập.
  // Hành động: gọi PATCH cập nhật trạng thái đơn.
  // Kết quả: bị chặn với mã 401 Unauthorized.
  it('no token → 401', async () => {
    const { id } = await codOrder();

    const res = await call('patch', `/api/v1/orders/admin/${id}/status`).send({
      status: 'PROCESSING',
    });

    expect(res.status).toBe(401);
  });

  // Bối cảnh: admin gọi API với UUID đơn hàng không tồn tại trong DB.
  // Hành động: gửi PATCH cập nhật trạng thái cho UUID toàn số 0.
  // Kết quả: trả về 404 kèm mã `ORDER_NOT_FOUND` (khẳng định đi vào đúng handler, không phải lỗi route).
  it('an unknown order id → 404', async () => {
    const admin = await createAdmin();
    await createBrand();

    const res = await setStatus(
      admin.token,
      '00000000-0000-0000-0000-000000000000',
      'PROCESSING',
    );

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ORDER_NOT_FOUND');
  });

  // Bối cảnh: đơn hàng thuộc thương hiệu mặc định (`petshop`), đồng thời tồn tại thương hiệu `gomsu`.
  // Hành động: admin gửi yêu cầu cập nhật đơn đó dưới ngữ cảnh thương hiệu `gomsu`.
  // Kết quả: đơn bị ẩn như không tồn tại (404 `ORDER_NOT_FOUND`) và giữ nguyên trạng thái CONFIRMED.
  it("an order of another brand looks like it does not exist (404) and is not changed", async () => {
    const admin = await createAdmin();
    const { id } = await codOrder(); // đơn thuộc thương hiệu petshop
    await createBrand('gomsu');

    const res = await setStatus(admin.token, id, 'PROCESSING', 'gomsu');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ORDER_NOT_FOUND');
    expect((await orderRow(id)).orderStatus).toBe('CONFIRMED');
  });
});

// Nhóm kịch bản kiểm thử tranh chấp đồng thời (race condition / concurrency)
describe('concurrency', () => {
  // Bối cảnh: đơn hàng đang ở trạng thái CONFIRMED, chạy lặp `ITER` lần để tăng khả năng đụng độ.
  // Hành động: bắn đồng thời 2 request chuyển sang PROCESSING bằng `Promise.all`.
  // Kết quả: ở mọi vòng lặp, chỉ đúng 1 request thắng (200) và request còn lại thua với 409
  // (`ORDER_STATE_CHANGED` khi cập nhật có điều kiện thất bại, hoặc `INVALID_STATE_TRANSITION`
  // khi request đến sau đọc thấy trạng thái đã đổi).
  it(`two admins pressing "Đang giao" at once: one 200, one 409 ORDER_STATE_CHANGED — ${ITER}x`, async () => {
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị đơn mới cho từng vòng thử race
      const { id } = await codOrder();

      // Gửi 2 yêu cầu chuyển trạng thái đồng thời
      const responses = await Promise.all([
        setStatus(admin.token, id, 'PROCESSING'),
        setStatus(admin.token, id, 'PROCESSING'),
      ]);

      // Thống kê mã HTTP và kiểm tra mã lỗi của request thua cuộc
      const hist = statusHistogram(responses);
      const loserCode = responses.find((r) => r.status === 409)?.body.error.code;
      if (
        hist[200] !== 1 ||
        hist[409] !== 1 ||
        (loserCode !== 'ORDER_STATE_CHANGED' &&
          loserCode !== 'INVALID_STATE_TRANSITION')
      ) {
        failures.push({ iteration: i, hist, loserCode });
      }

      // Dọn sạch bảng đơn hàng/giỏ hàng trước khi sang vòng tiếp theo
      await pool.query(
        'TRUNCATE "Order", "OrderItem", "CartItem", "Cart" CASCADE',
      );
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: đơn hàng đã chuyển sang PROCESSING (đang giao), lặp lại `ITER` lần.
  // Hành động: chạy đua đồng thời giữa "Hoàn tất" (`COMPLETED`) và "Huỷ" (`/cancel`) bằng `Promise.all`.
  // Kết quả: vì `PROCESSING → CANCELLED` không phải chuyển đổi hợp lệ, lệnh hủy luôn thất bại;
  // đơn luôn kết thúc ở `COMPLETED` và tồn kho giữ nguyên (không bị hoàn kho nhầm cho hàng đã giao).
  it('"Hoàn tất" racing "Huỷ" on a PROCESSING order never ends in a mixed state', async () => {
    const admin = await createAdmin();

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị đơn ở trạng thái PROCESSING và ghi nhận tồn kho trước khi chạy đua
      const { id, variant } = await codOrder();
      await setStatus(admin.token, id, 'PROCESSING');
      const before = await variantStock(variant.id);

      // Chạy song song 2 thao tác xung đột: hoàn tất đơn vs hủy đơn
      await Promise.all([
        setStatus(admin.token, id, 'COMPLETED'),
        call('patch', `/api/v1/orders/admin/${id}/cancel`, {
          token: admin.token,
        }),
      ]);

      // Xác minh đơn luôn kết thúc sạch ở COMPLETED và tồn kho không hề bị cộng lại
      expect((await orderRow(id)).orderStatus).toBe('COMPLETED');
      expect(await variantStock(variant.id)).toEqual(before);

      // Dọn dữ liệu bảng cho vòng lặp kế tiếp
      await pool.query(
        'TRUNCATE "Order", "OrderItem", "CartItem", "Cart" CASCADE',
      );
    }
  });
});

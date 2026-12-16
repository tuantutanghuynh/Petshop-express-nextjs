// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { pool, countRows, orderRow, variantStock } from './helpers/db';
import { call, LEAK } from './helpers/http';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
  validShipping,
} from './helpers/factories';

// =============================================================================================
// Bộ test chức năng cho các endpoint đơn hàng (Order): đặt hàng, bảo mật, phân quyền và
// vòng đời trạng thái đơn hàng.
//
// Tại sao cần kiểm tra?
// - Đặt hàng liên quan trực tiếp đến tiền, tồn kho và dữ liệu nhạy cảm của khách hàng.
// - Cần đảm bảo dữ liệu đầu vào được kiểm duyệt chặt (validation), client không thể giả mạo
//   giá tiền hay trạng thái đơn, khách hàng không đọc trộm đơn của người khác (IDOR), và
//   các bước chuyển trạng thái đơn hàng (state machine) luôn đúng quy tắc nghiệp vụ:
//     + PENDING_PAYMENT → CONFIRMED | CANCELLED
//     + CONFIRMED → PROCESSING | CANCELLED
//     + COMPLETED / CANCELLED là trạng thái kết thúc (terminal), không thể thay đổi tiếp.
// - Các bài test tranh chấp đồng thời (concurrency/race condition) nằm ở file order.race.test.ts.
// =============================================================================================

// Helper tạo nhanh một kịch bản mua hàng chuẩn:
// 1 brand con + 1 sản phẩm giá 80.000đ (có số lượng tồn kho tùy chọn) + 1 user có sẵn hàng trong giỏ.
async function shopWithCart(stock = 10, quantity = 1) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    variants: [{ stock, price: 80_000 }],
  });
  const user = await createUser();

  await fillCart(user.id, [{ variantId: product.variants[0].id, quantity }]);

  return { product, variant: product.variants[0], user };
}

// Helper gọi nhanh API POST /api/v1/orders với token, body mặc định là đơn COD và brand tùy chọn.
const place = (
  token: string,
  body: Record<string, unknown> = orderBody('COD'),
  brand?: string | null,
) => call('post', '/api/v1/orders', { token, brand }).send(body);

// Nhóm test kiểm tra validation đầu vào khi tạo đơn hàng (POST /orders):
// phương thức thanh toán, thông tin giao hàng, độ dài ghi chú, giỏ hàng rỗng và tiếng Việt có dấu.
describe('POST /orders — validation (levels 1, 2)', () => {
  // Bối cảnh: User có sẵn 1 sản phẩm trong giỏ (tồn kho = 10), gửi các payload thiếu/sai định dạng.
  // Hành động: Gửi POST /orders với từng trường hợp dữ liệu không hợp lệ.
  // Kết quả: Trả về 422 VALIDATION_ERROR, không lộ stack trace/nội bộ, không tạo đơn nào và tồn kho giữ nguyên.
  it.each([
    ['missing paymentMethod', { shippingAddress: validShipping }],
    [
      'VNPAY is reserved, not accepted yet',
      { paymentMethod: 'VNPAY', shippingAddress: validShipping },
    ],
    [
      'unknown payment method',
      { paymentMethod: 'BITCOIN', shippingAddress: validShipping },
    ],
    [
      'missing phone',
      { paymentMethod: 'COD', shippingAddress: { ...validShipping, phone: '' } },
    ],
    [
      'phone only spaces',
      { paymentMethod: 'COD', shippingAddress: { ...validShipping, phone: '   ' } },
    ],
    [
      'missing city',
      { paymentMethod: 'COD', shippingAddress: { ...validShipping, city: undefined } },
    ],
    [
      'shippingAddress is a string',
      { paymentMethod: 'COD', shippingAddress: '12 Lê Lợi' },
    ],
    ['note of 501 characters', { ...orderBody('COD'), note: 'n'.repeat(501) }],
  ])('rejects %s with 422 and changes nothing', async (_name, body) => {
    // Chuẩn bị dữ liệu giỏ hàng hợp lệ
    const { user, variant } = await shopWithCart();

    // Gọi API đặt hàng với dữ liệu sai
    const res = await place(user.token, body as Record<string, unknown>);

    // Kiểm tra mã lỗi, không rò rỉ thông tin nhạy cảm và DB không bị thay đổi
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    expect(await countRows('Order')).toBe(0);
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });

  // Bối cảnh: User có hàng trong giỏ và gửi ghi chú (note) dài đúng giới hạn biên 500 ký tự.
  // Hành động: Gọi POST /orders.
  // Kết quả: Hệ thống chấp nhận và tạo đơn thành công (201).
  it('accepts a note of exactly 500 characters (boundary)', async () => {
    const { user } = await shopWithCart();

    expect(
      (await place(user.token, { ...orderBody('COD'), note: 'n'.repeat(500) })).status,
    ).toBe(201);
  });

  // Bối cảnh: User đã đăng nhập nhưng chưa thêm sản phẩm nào vào giỏ hàng.
  // Hành động: Gọi POST /orders.
  // Kết quả: Bị từ chối với mã 422 và mã lỗi CART_EMPTY.
  it('an empty cart answers 422 CART_EMPTY', async () => {
    await createBrand();
    const u = await createUser();

    const res = await place(u.token);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CART_EMPTY');
  });

  // Bối cảnh: Tên người nhận có dấu tiếng Việt và khoảng trắng thừa ở hai đầu.
  // Hành động: Gọi POST /orders với fullName là '  Đặng Thị Ổn  '.
  // Kết quả: Tạo đơn thành công (201), validator cắt khoảng trắng thừa nhưng giữ nguyên vẹn ký tự tiếng Việt.
  it('keeps Vietnamese text in the shipping snapshot byte-for-byte (level 9)', async () => {
    const { user } = await shopWithCart();

    const res = await place(user.token, {
      paymentMethod: 'COD',
      shippingAddress: { ...validShipping, fullName: '  Đặng Thị Ổn  ' },
    });

    expect(res.status).toBe(201);
    // Kiểm tra tên đã được trim hai đầu và không bị lỗi font/mất dấu tiếng Việt
    expect(res.body.data.shippingAddress.fullName).toBe('Đặng Thị Ổn');
  });
});

// Nhóm test chống lạm dụng và tấn công bảo mật khi đặt hàng (POST /orders):
// giả mạo giá tiền/trạng thái, nhồi dữ liệu rác vào JSON, chèn mã độc XSS/SQLi và đoán mã đơn.
describe('POST /orders — abuse (level 8)', () => {
  // Bối cảnh: User có 2 sản phẩm giá 80.000đ/sp trong giỏ, nhưng cố tình gửi kèm giá rẻ (1đ),
  // phí ship âm, trạng thái COMPLETED/PAID và userId của người khác trong request body.
  // Hành động: Gọi POST /orders với các trường giả mạo đó.
  // Kết quả: Server bỏ qua hoàn toàn các trường nhạy cảm từ client, tự tính tiền từ DB (160.000đ)
  // và gán đúng trạng thái/chủ sở hữu thật của đơn COD.
  it('ignores money and status fields sent by the client (prices always come from the DB)', async () => {
    const { user } = await shopWithCart(10, 2);

    const res = await place(user.token, {
      ...orderBody('COD'),
      subtotal: 1,
      grandTotal: 1,
      shippingFee: -500_000,
      orderStatus: 'COMPLETED',
      paymentStatus: 'PAID',
      userId: 'someone-else',
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      subtotal: 160_000,
      grandTotal: 160_000,
      shippingFee: 0,
      orderStatus: 'CONFIRMED',
      paymentStatus: 'UNPAID',
      userId: user.id,
    });
  });

  // Bối cảnh: Client gửi thêm các field rác dung lượng lớn (junk 200KB, isAdmin) bên trong shippingAddress.
  // Hành động: Gọi POST /orders.
  // Kết quả: Không bị lỗi server (< 500); nếu tạo đơn thành công (201) thì snapshot địa chỉ lưu trong DB
  // chỉ chứa các trường hợp lệ, không lưu các field thừa gây phình DB.
  it('does not persist arbitrary extra fields inside shippingAddress (it is a frozen snapshot)', async () => {
    // Route chỉ validate các trường địa chỉ hợp lệ; cần đảm bảo controller lọc bỏ field lạ
    // để client không thể nhồi hàng MB JSON rác vào mỗi dòng Order trong DB.
    const { user } = await shopWithCart();

    const res = await place(user.token, {
      paymentMethod: 'COD',
      shippingAddress: {
        ...validShipping,
        junk: 'x'.repeat(200_000),
        isAdmin: true,
      },
    });

    expect(res.status).toBeLessThan(500);

    if (res.status === 201) {
      const row = await orderRow(res.body.data.id);
      expect(Object.keys(row.shippingAddress)).not.toContain('junk');
      expect(Object.keys(row.shippingAddress)).not.toContain('isAdmin');
    }
  });

  // Bối cảnh: Client gửi ghi chú chứa chuỗi XSS (<script>...) và SQL injection (' OR 1=1 --).
  // Hành động: Gọi POST /orders.
  // Kết quả: Tạo đơn thành công (201) và chuỗi được lưu nguyên văn như plain text trong DB, không bị thực thi.
  it('a malicious note is stored as plain text, not interpreted', async () => {
    const { user } = await shopWithCart();
    const note = `<script>alert(1)</script>' OR 1=1 --`;

    const res = await place(user.token, { ...orderBody('COD'), note });

    expect(res.status).toBe(201);
    expect((await orderRow(res.body.data.id)).note).toBe(note);
  });

  // Bối cảnh: Tạo liên tiếp 15 đơn hàng khác nhau cho cùng 1 sản phẩm.
  // Hành động: Gom toàn bộ mã đơn (code) trả về từ 15 lần đặt hàng.
  // Kết quả: Cả 15 mã đơn đều duy nhất (không trùng) và khớp định dạng ngẫu nhiên NP-YYMMDD-XXXXXX
  // để kẻ xấu không thể đoán mã đơn hàng kế tiếp.
  it('order codes are unique and not sequential (cannot guess a neighbour)', async () => {
    // Chuẩn bị sản phẩm có đủ 100 tồn kho để đặt 15 đơn liên tiếp
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{ stock: 100 }] });
    const codes: string[] = [];

    // Đặt 15 đơn từ 15 user khác nhau và thu thập mã đơn
    for (let i = 0; i < 15; i += 1) {
      const u = await createUser();
      await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);
      codes.push((await place(u.token)).body.data.code);
    }

    // Kiểm tra không trùng mã nào và đúng format ngẫu nhiên
    expect(new Set(codes).size).toBe(15);
    for (const c of codes) expect(c).toMatch(/^NP-\d{6}-[0-9A-Z]{6}$/);
  });
});

// Nhóm test kiểm soát truy cập và phân quyền (access control) khi xem/quản lý đơn hàng:
// cô lập dữ liệu theo user, chống IDOR, giới hạn phân trang, chặn customer gọi API admin và lọc theo brand.
describe('reading orders — access control (level 3)', () => {
  // Bối cảnh: Có 2 khách hàng A và B cùng đặt đơn hàng trên hệ thống.
  // Hành động: Khách hàng A gọi GET /api/v1/orders.
  // Kết quả: Trả về 200 và chỉ liệt kê đúng 1 đơn hàng của A, không lẫn đơn của B.
  it('GET /orders lists only the caller’s own orders for the current brand', async () => {
    // User A đặt 1 đơn
    const a = await shopWithCart();
    await place(a.user.token);

    // User B đặt 1 đơn khác
    const b = await createUser();
    await fillCart(b.id, [{ variantId: a.variant.id, quantity: 1 }]);
    await place(b.token);

    // User A lấy danh sách đơn của mình
    const res = await call('get', '/api/v1/orders', { token: a.user.token });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].userId).toBe(a.user.id);
    expect(res.body.meta.total).toBe(1);
  });

  // Bối cảnh: Chủ đơn (owner) tạo 1 đơn hàng có mã code; người lạ (stranger) biết được mã code đó.
  // Hành động: Người lạ và chủ đơn lần lượt gọi GET /api/v1/orders/:code.
  // Kết quả: Người lạ nhận 404 (ẩn sự tồn tại của đơn, chống IDOR), còn chủ đơn nhận 200.
  it('IDOR: knowing another customer’s order code is not enough to read it', async () => {
    const owner = await shopWithCart();
    const code = (await place(owner.user.token)).body.data.code;
    const stranger = await createUser();

    expect(
      (await call('get', `/api/v1/orders/${code}`, { token: stranger.token })).status,
    ).toBe(404);
    expect(
      (await call('get', `/api/v1/orders/${code}`, { token: owner.user.token })).status,
    ).toBe(200);
  });

  // Bối cảnh: User gửi query pageSize=1000 quá lớn để cố lấy toàn bộ dữ liệu một lúc.
  // Hành động: Gọi GET /api/v1/orders?pageSize=1000.
  // Kết quả: Hệ thống tự giới hạn meta.pageSize tối đa ở mức 50.
  it('pageSize on GET /orders is capped at 50', async () => {
    const { user } = await shopWithCart();

    const res = await call('get', '/api/v1/orders?pageSize=1000', {
      token: user.token,
    });

    expect(res.body.meta.pageSize).toBe(50);
  });

  // Bối cảnh: Khách hàng thường có 1 đơn BANK_TRANSFER đang chờ thanh toán.
  // Hành động: Khách hàng cố gọi các endpoint dành riêng cho admin (xem list, xác nhận thanh toán, hủy đơn).
  // Kết quả: Tất cả đều bị chặn với mã 403 và trạng thái đơn hàng trong DB không bị thay đổi.
  it('a customer cannot use the admin endpoints (403)', async () => {
    const { user } = await shopWithCart();
    const id = (await place(user.token, orderBody('BANK_TRANSFER'))).body.data.id;

    // Lần lượt gọi từng API admin bằng token của customer thường
    for (const [m, url] of [
      ['get', '/api/v1/orders/admin/list'],
      ['patch', `/api/v1/orders/admin/${id}/confirm-payment`],
      ['patch', `/api/v1/orders/admin/${id}/cancel`],
    ] as const) {
      expect((await call(m, url, { token: user.token })).status).toBe(403);
    }

    // Đảm bảo đơn hàng vẫn giữ nguyên trạng thái PENDING_PAYMENT
    expect((await orderRow(id)).orderStatus).toBe('PENDING_PAYMENT');
  });

  // Bối cảnh: Có 1 đơn hàng thuộc brand mặc định (pet) và 1 brand khác tên 'gomsu' chưa có đơn nào.
  // Hành động: Admin gọi GET /orders/admin/list với bộ lọc orderStatus và header X-Brand-Slug khác nhau.
  // Kết quả: Brand pet thấy 1 đơn, brand gomsu thấy 0 đơn; thông tin user đi kèm chỉ gồm id, email, fullName (không lộ password hash).
  it('admin list is scoped to the brand in X-Brand-Slug and filters by status', async () => {
    // Chuẩn bị admin, 1 đơn PENDING_PAYMENT ở brand mặc định và tạo thêm brand 'gomsu'
    const admin = await createAdmin();
    const { user } = await shopWithCart();
    await place(user.token, orderBody('BANK_TRANSFER'));
    await createBrand('gomsu');

    // Gọi API admin list cho từng brand
    const pet = await call(
      'get',
      '/api/v1/orders/admin/list?orderStatus=PENDING_PAYMENT',
      { token: admin.token },
    );
    const pottery = await call('get', '/api/v1/orders/admin/list', {
      token: admin.token,
      brand: 'gomsu',
    });

    expect(pet.body.meta.total).toBe(1);
    expect(pottery.body.meta.total).toBe(0);
    // Đảm bảo dữ liệu user trả ra chỉ có đúng 3 trường an toàn, tuyệt đối không lộ mật khẩu
    expect(Object.keys(pet.body.data[0].user).sort()).toEqual([
      'email',
      'fullName',
      'id',
    ]);
  });
});

// Nhóm test kiểm tra máy trạng thái đơn hàng (order state machine):
// xác nhận thanh toán, hủy đơn, hoàn kho, chặn chuyển trạng thái sai và worker dọn đơn hết hạn.
describe('order state machine (level 4)', () => {
  // Helper tạo nhanh một đơn chuyển khoản (BANK_TRANSFER) đang ở trạng thái PENDING_PAYMENT
  // với 1 sản phẩm (tồn kho ban đầu 10, đang giữ chỗ 1).
  async function pendingOrder() {
    const { user, variant } = await shopWithCart(10, 1);
    const id = (await place(user.token, orderBody('BANK_TRANSFER'))).body.data
      .id as string;

    return { id, variant };
  }

  // Bối cảnh: Đơn chuyển khoản đã bị admin hủy trước đó.
  // Hành động: Admin gọi API confirm-payment cho đơn đã hủy này.
  // Kết quả: Trả về 409 INVALID_STATE_TRANSITION và tồn kho vẫn giữ nguyên (stock: 10, reserved: 0).
  it('cannot confirm a cancelled order (409) and stock stays put', async () => {
    const admin = await createAdmin();
    const { id, variant } = await pendingOrder();

    // Hủy đơn trước, sau đó thử xác nhận thanh toán
    await call('patch', `/api/v1/orders/admin/${id}/cancel`, {
      token: admin.token,
    });
    const res = await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
      token: admin.token,
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });

  // Bối cảnh: Đơn chuyển khoản đã được admin xác nhận thanh toán thành công 1 lần.
  // Hành động: Admin gọi confirm-payment thêm lần thứ hai.
  // Kết quả: Bị từ chối với mã 409 và mã lỗi ALREADY_PAID.
  it('confirming an already paid order answers 409 ALREADY_PAID', async () => {
    const admin = await createAdmin();
    const { id } = await pendingOrder();

    await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
      token: admin.token,
    });
    const res = await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
      token: admin.token,
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PAID');
  });

  // Bối cảnh: Đơn chuyển khoản đã được xác nhận thanh toán (stock đã trừ từ 10 xuống 9, reserved = 0).
  // Hành động: Admin gọi API hủy đơn (cancel).
  // Kết quả: Hủy thành công (200) và cộng trả lại 1 sản phẩm về kho (stock về lại 10, reserved: 0).
  it('cancelling a CONFIRMED (paid) order puts the units back on the shelf', async () => {
    const admin = await createAdmin();
    const { id, variant } = await pendingOrder();

    // Xác nhận thanh toán -> tồn kho thực giảm xuống 9
    await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
      token: admin.token,
    });
    expect(await variantStock(variant.id)).toEqual({ stock: 9, reserved: 0 });

    // Hủy đơn đã xác nhận -> tồn kho được hoàn lại về 10
    expect(
      (
        await call('patch', `/api/v1/orders/admin/${id}/cancel`, {
          token: admin.token,
        })
      ).status,
    ).toBe(200);
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });

  // Bối cảnh: Đơn hàng đã ở trạng thái kết thúc COMPLETED (cập nhật trực tiếp trong DB).
  // Hành động: Admin gọi API hủy đơn (cancel).
  // Kết quả: Bị từ chối với mã 409 vì đơn đã hoàn tất không thể hủy.
  it('a terminal order (COMPLETED / CANCELLED) cannot be cancelled again', async () => {
    const admin = await createAdmin();
    const { id } = await pendingOrder();

    await pool.query(
      `UPDATE "Order" SET "orderStatus" = 'COMPLETED' WHERE id = $1`,
      [id],
    );

    expect(
      (
        await call('patch', `/api/v1/orders/admin/${id}/cancel`, {
          token: admin.token,
        })
      ).status,
    ).toBe(409);
  });

  // Bối cảnh: Đơn COD sau khi đặt đã tự động ở trạng thái CONFIRMED và đã trừ kho (stock = 9).
  // Hành động: Admin gọi confirm-payment lên đơn COD này.
  // Kết quả: Bị từ chối với mã 409 và tồn kho không bị trừ thêm lần nữa (vẫn là 9).
  it('confirm-payment on a COD order (already CONFIRMED, cash on delivery) is refused', async () => {
    const admin = await createAdmin();
    const { user, variant } = await shopWithCart();
    const id = (await place(user.token, orderBody('COD'))).body.data.id;

    expect(
      (
        await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
          token: admin.token,
        })
      ).status,
    ).toBe(409);
    expect(await variantStock(variant.id)).toEqual({ stock: 9, reserved: 0 });
  });

  // Bối cảnh: Admin gửi một UUID đơn hàng không tồn tại trong hệ thống.
  // Hành động: Gọi API confirm-payment và cancel với UUID giả.
  // Kết quả: Cả hai API đều trả về 404.
  it('unknown order id → 404 on confirm and cancel', async () => {
    const admin = await createAdmin();
    await createBrand();
    const fake = '00000000-0000-0000-0000-000000000000';

    expect(
      (
        await call('patch', `/api/v1/orders/admin/${fake}/confirm-payment`, {
          token: admin.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call('patch', `/api/v1/orders/admin/${fake}/cancel`, {
          token: admin.token,
        })
      ).status,
    ).toBe(404);
  });

  // Bối cảnh: Khách đã đặt đơn chuyển khoản, nhưng sau đó biến thể sản phẩm (ProductVariant) bị xóa khỏi DB.
  // Hành động: Admin gọi confirm-payment cho đơn hàng này.
  // Kết quả: Vẫn xác nhận thành công (200) mà không lỗi, dữ liệu snapshot item (số lượng, đơn giá) được bảo toàn
  // với variantId trở thành null.
  it('an order whose variant was deleted can still be confirmed (snapshot survives, stock untouched)', async () => {
    const admin = await createAdmin();
    const { id, variant } = await pendingOrder();

    // Xóa biến thể gốc trong DB để mô phỏng sản phẩm bị gỡ sau khi khách đã đặt
    await pool.query(`DELETE FROM "ProductVariant" WHERE id = $1`, [variant.id]);

    const res = await call('patch', `/api/v1/orders/admin/${id}/confirm-payment`, {
      token: admin.token,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({
      variantId: null,
      quantity: 1,
      unitPrice: 80_000,
    });
  });

  // Bối cảnh: Đơn chuyển khoản đang chờ thanh toán có mốc thời gian hết hạn (expiresAt).
  // Hành động:
  //   1. Đặt expiresAt ở tương lai (+1 phút) rồi chạy worker releaseExpiredOrders().
  //   2. Đặt expiresAt ở quá khứ (-1 phút) rồi chạy lại worker releaseExpiredOrders().
  // Kết quả:
  //   - Trước hạn: worker bỏ qua (trả về 0), đơn giữ nguyên PENDING_PAYMENT.
  //   - Quá hạn: worker hủy đúng 1 đơn (CANCELLED / EXPIRED, expiresAt = null) và nhả phần giữ chỗ (reserved về 0).
  it('level 9: the sweeper leaves an order alone one minute BEFORE its deadline and expires it one minute AFTER', async () => {
    const { releaseExpiredOrders } = await import(
      '../../workers/releaseExpiredOrders'
    );
    const { id, variant } = await pendingOrder();

    // Trường hợp 1: Còn 1 phút mới hết hạn -> worker chưa được phép hủy đơn
    await pool.query(
      `UPDATE "Order" SET "expiresAt" = (now() AT TIME ZONE 'UTC') + interval '1 minute' WHERE id = $1`,
      [id],
    );
    expect(await releaseExpiredOrders()).toBe(0);
    expect((await orderRow(id)).orderStatus).toBe('PENDING_PAYMENT');

    // Trường hợp 2: Đã quá hạn 1 phút -> worker phải hủy đơn và nhả tồn kho đang reserved
    await pool.query(
      `UPDATE "Order" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE id = $1`,
      [id],
    );
    expect(await releaseExpiredOrders()).toBe(1);
    expect(await orderRow(id)).toMatchObject({
      orderStatus: 'CANCELLED',
      paymentStatus: 'EXPIRED',
      expiresAt: null,
    });
    expect(await variantStock(variant.id)).toEqual({ stock: 10, reserved: 0 });
  });
});

// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORDER_CREATE_LIMIT_PER_HOUR } from '../../constants/rateLimit';
import { PRODUCT_STATUS } from '../../constants/product';
import prisma from '../../services/prisma';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { call } from './helpers/http';

/**
 * Bộ test kiểm thử bảo mật & làm cứng dữ liệu đầu vào (Input Hardening — Audit 2026-12-13, đợt 2)
 * cho các luồng cần kết nối database thật:
 * 1. Yêu cầu báo giá (quote request) chỉ chấp nhận sản phẩm đang mở bán thuộc đúng storefront (S-1).
 * 2. Kiểm tra chặt chẽ kiểu dữ liệu, độ dài chuỗi và số tiền khi tạo/đóng báo giá (S-9).
 * 3. Đăng nhập và đặt lại mật khẩu không làm lộ email nào đã có tài khoản (S-7).
 * 4. Validate địa chỉ giao hàng (S-9) và giới hạn tốc độ đặt hàng theo từng tài khoản (S-16).
 */

// Khôi phục toàn bộ spy/mock (ví dụ spy trên bcrypt.compare) sau mỗi test case.
afterEach(() => {
  vi.restoreAllMocks();
});

// Thông tin khách vãng lai mặc định dùng khi gửi yêu cầu báo giá.
const guest = {
  customerName: 'Lê Minh',
  phone: '0912345678',
  address: 'Q.3, TP.HCM',
};

// Helper gửi POST /api/v1/quote-requests kèm thông tin khách mặc định và phần body ghi đè.
const quote = (body: object, brand?: string) =>
  call('post', '/api/v1/quote-requests', { brand }).send({ ...guest, ...body });

// =============================================================================================
// Nhóm 1 (S-1): Yêu cầu báo giá chỉ được phép chứa sản phẩm đang bán của đúng storefront hiện tại
// =============================================================================================
describe('quote requests only take what this shop sells (S-1)', () => {
  // Bối cảnh: sản phẩm ở trạng thái DRAFT hoặc ARCHIVED (chưa công bố / đã lưu trữ).
  // Hành động: khách gửi yêu cầu báo giá chỉ gồm biến thể của sản phẩm ẩn đó.
  // Kết quả: API trả 400 ITEMS_UNAVAILABLE và không tạo bản ghi QuoteRequest nào trong DB.
  it.each([PRODUCT_STATUS.DRAFT, PRODUCT_STATUS.ARCHIVED])(
    'a %s product cannot be read through a quote',
    async (status) => {
      // Chuẩn bị sản phẩm ẩn thuộc brand mặc định.
      const { child } = await createBrand();
      const hidden = await createProduct(child.id, { status, name: 'Hàng chưa công bố' });

      // Gửi yêu cầu báo giá với biến thể của sản phẩm ẩn.
      const res = await quote({
        items: [{ variantId: hidden.variants[0].id, quantity: 1 }],
      });

      // Kiểm tra bị từ chối và DB không lưu bản ghi nào.
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ITEMS_UNAVAILABLE');
      expect(await prisma.quoteRequest.count()).toBe(0);
    },
  );

  // Bối cảnh: có hai storefront khác nhau (`petshop` mặc định và `gomsu`).
  // Hành động: gửi báo giá lên `petshop` nhưng dùng variantId thuộc sản phẩm của `gomsu`.
  // Kết quả: trả lỗi ITEMS_UNAVAILABLE để ngăn đọc chéo sản phẩm giữa các shop.
  it('nor one of another storefront', async () => {
    await createBrand();
    const other = await createBrand('gomsu');
    const p = await createProduct(other.child.id);

    expect(
      (await quote({ items: [{ variantId: p.variants[0].id, quantity: 1 }] })).body.error.code,
    ).toBe('ITEMS_UNAVAILABLE');
  });

  // Bối cảnh: giỏ báo giá có lẫn 1 sản phẩm hợp lệ và 1 sản phẩm DRAFT (ẩn).
  // Hành động: gửi yêu cầu báo giá chứa cả 2 biến thể.
  // Kết quả: trả 201, hệ thống tự loại bỏ sản phẩm ẩn và chỉ lưu đúng 1 sản phẩm hợp lệ.
  it('a hidden item is left out and the rest of the request goes through', async () => {
    const { child } = await createBrand();
    const ok = await createProduct(child.id);
    const hidden = await createProduct(child.id, { status: PRODUCT_STATUS.DRAFT });

    expect(
      (
        await quote({
          items: [ok, hidden].map((p) => ({ variantId: p.variants[0].id, quantity: 1 })),
        })
      ).status,
    ).toBe(201);
    expect((await prisma.quoteRequest.findFirstOrThrow()).items).toHaveLength(1);
  });
});

// =============================================================================================
// Nhóm 2 (S-9): Làm sạch và kiểm tra chặt các trường đầu vào của yêu cầu báo giá
// =============================================================================================
describe('quote request fields (S-9)', () => {
  // Bối cảnh: client gửi mảng `items` chứa phần tử sai kiểu (null, chuỗi, object lồng, số)
  // hoặc gửi kèm số lượng thập phân (1.5).
  // Hành động: lần lượt gọi API tạo báo giá với các payload dị dạng, sau đó gửi payload có 1 item hợp lệ.
  // Kết quả: payload hỏng trả 400 (không crash 500); payload hỗn hợp tạo 201 và làm tròn số lượng về số nguyên (1).
  it('broken items are 4xx, not 500, and quantities are whole numbers', async () => {
    const { child } = await createBrand();
    const variantId = (await createProduct(child.id)).variants[0].id;

    // Các payload items hoàn toàn không hợp lệ đều phải trả về 400.
    for (const items of [[null], ['x'], [{ variantId: { not: '' } }], [{ variantId: 5 }]]) {
      expect((await quote({ items })).status).toBe(400);
    }

    // Khi có ít nhất 1 item hợp lệ, phần tử null bị bỏ qua và quantity 1.5 được chuẩn hóa về số nguyên 1.
    expect((await quote({ items: [null, { variantId, quantity: 1.5 }] })).status).toBe(201);
    expect((await prisma.quoteRequest.findFirstOrThrow()).items).toMatchObject([{ quantity: 1 }]);
  });

  // Bối cảnh: các trường văn bản vượt quá độ dài tối đa hoặc email sai định dạng.
  // Hành động: gửi báo giá kèm một trường không hợp lệ.
  // Kết quả: trả 422 và chỉ rõ tên trường bị lỗi trong `error.details[0].path`.
  it.each([
    ['address', 'a'.repeat(301)],
    ['note', 'a'.repeat(1001)],
    ['customerName', 'a'.repeat(101)],
    ['email', 'not-an-email'],
  ])('refuses a bad %s', async (field, value) => {
    const { child } = await createBrand();
    const variantId = (await createProduct(child.id)).variants[0].id;

    const res = await quote({
      items: [{ variantId, quantity: 1 }],
      [field]: value,
    });

    expect(res.status).toBe(422);
    expect(res.body.error.details[0].path).toBe(field);
  });

  // Bối cảnh: admin muốn đóng (CLOSED) một yêu cầu báo giá kèm `finalAmount` không hợp lệ
  // (null, chuỗi rỗng, chuỗi số, số vượt giới hạn int 3 tỷ, hoặc mảng).
  // Hành động: gọi PATCH trạng thái sang CLOSED với từng giá trị lỗi.
  // Kết quả: trả 400 và trạng thái báo giá trong DB vẫn giữ nguyên là `NEW`.
  it.each([
    ['null', null],
    ['an empty text', ''],
    ['a text', '100'],
    ['3 billion', 3_000_000_000],
    ['a list', [5]],
  ])('closing with %s as the amount is refused', async (_n, finalAmount) => {
    // Chuẩn bị sản phẩm, tài khoản admin và một yêu cầu báo giá mới.
    const { child } = await createBrand();
    const admin = await createAdmin();
    const variantId = (await createProduct(child.id)).variants[0].id;
    const { id } = (await quote({ items: [{ variantId, quantity: 1 }] })).body.data;

    // Thử đóng báo giá với số tiền không hợp lệ.
    const res = await call('patch', `/api/v1/quote-requests/admin/${id}/status`, {
      token: admin.token,
    }).send({ status: 'CLOSED', finalAmount });

    // Kiểm tra yêu cầu bị từ chối và trạng thái chưa bị thay đổi.
    expect(res.status).toBe(400);
    expect((await prisma.quoteRequest.findFirstOrThrow()).status).toBe('NEW');
  });
});

// =============================================================================================
// Nhóm 3 (S-7): Chống dò tìm tài khoản (account enumeration) khi đăng nhập và đặt lại mật khẩu
// =============================================================================================
describe('signing in and resetting a password do not reveal who has an account (S-7)', () => {
  // Bối cảnh: có một email đã đăng ký (nhưng dùng token sai) và một email hoàn toàn không tồn tại.
  // Hành động: gọi API reset-password cho cả hai email.
  // Kết quả: HTTP status và toàn bộ response body của hai trường hợp phải giống hệt nhau.
  it('reset answers the same for an unknown address and for a wrong token', async () => {
    const u = await createUser();
    const reset = (email: string) =>
      call('post', '/api/v1/auth/reset-password', { brand: null }).send({
        email,
        token: 'wrong',
        newPassword: 'NewPass#456',
      });

    const known = await reset(u.email);
    const unknown = await reset('nobody@example.com');

    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
  });

  // Bối cảnh: kẻ tấn công thử đăng nhập bằng một email không tồn tại để đo thời gian phản hồi.
  // Hành động: gắn spy vào `bcrypt.compare` rồi gọi API login với email lạ.
  // Kết quả: trả 401 nhưng `bcrypt.compare` vẫn được gọi đúng 1 lần với dummy hash có cost factor = 10
  // (bằng đúng cost lúc đăng ký) nhằm chống tấn công đo thời gian (timing attack).
  it('login hashes the password for an unknown address too, so both take the same time', async () => {
    // Theo dõi lời gọi `bcrypt.compare` để xác nhận hệ thống vẫn thực hiện băm giả.
    const compare = vi.spyOn(bcrypt, 'compare');

    const res = await call('post', '/api/v1/auth/login', { brand: null }).send({
      email: 'nobody@example.com',
      password: 'Secret#123',
    });

    expect(res.status).toBe(401);
    expect(compare).toHaveBeenCalledTimes(1);
    // Đảm bảo dummy hash dùng cùng số vòng lặp (10) như khi tạo tài khoản thật.
    expect(bcrypt.getRounds(compare.mock.calls[0][1])).toBe(10);
  });
});

// =============================================================================================
// Nhóm 4: Kiểm tra đầu vào địa chỉ giao hàng (S-9) và giới hạn đặt hàng theo tài khoản (S-16)
// =============================================================================================
describe('placing orders', () => {
  // Helper đặt đơn hàng COD với phần trường ghi đè tùy chọn.
  const order = (token: string, over: object = {}) =>
    call('post', '/api/v1/orders', { token }).send({ ...orderBody('COD'), ...over });

  // Bối cảnh: người dùng có sản phẩm trong giỏ nhưng truyền sai kiểu dữ liệu hoặc vượt độ dài
  // ở một trường thuộc `shippingAddress`.
  // Hành động: gửi POST /api/v1/orders với trường địa chỉ hỏng.
  // Kết quả: trả 422 và đường dẫn lỗi trỏ chính xác tới `shippingAddress.<field>`.
  it.each([
    ['fullName', { a: 1 }],
    ['phone', ['1']],
    ['addressLine', 'a'.repeat(301)],
    ['city', 'a'.repeat(101)],
  ])('refuses a bad %s in the address (S-9)', async (field, value) => {
    // Chuẩn bị người dùng và giỏ hàng hợp lệ.
    const { child } = await createBrand();
    const u = await createUser();
    const p = await createProduct(child.id);
    await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    // Ghi đè trường địa chỉ bằng giá trị sai định dạng rồi đặt hàng.
    const res = await order(u.token, {
      shippingAddress: { ...orderBody().shippingAddress, [field]: value },
    });

    expect(res.status).toBe(422);
    expect(res.body.error.details[0].path).toBe(`shippingAddress.${field}`);
  });

  // Bối cảnh: hệ thống giới hạn số đơn hàng tạo thành công mỗi giờ theo từng tài khoản (`ORDER_CREATE_LIMIT_PER_HOUR`).
  // Hành động:
  //   1. Tài khoản `u` thử đặt hàng 3 lần khi giỏ trống (đều thất bại 422).
  //   2. Tài khoản `u` nạp giỏ và đặt thành công đúng bằng hạn mức giờ.
  //   3. Tài khoản `u` đặt thêm 1 đơn vượt hạn mức, trong khi tài khoản `other` đặt đơn đầu tiên.
  // Kết quả: 3 lần thất bại không bị trừ vào hạn mức; đơn vượt ngưỡng của `u` bị chặn 429 RATE_LIMITED;
  // còn tài khoản `other` vẫn đặt thành công 201 (giới hạn tách biệt theo tài khoản).
  it('is limited per account, not per address, and failed tries do not count (S-16)', async () => {
    // Chuẩn bị hai người dùng và sản phẩm đủ tồn kho (500) cho toàn bộ vòng lặp.
    const { child } = await createBrand();
    const [u, other] = [await createUser(), await createUser()];
    const variantId = (
      await createProduct(child.id, { variants: [{ stock: 500 }] })
    ).variants[0].id;

    // 3 lần đặt thất bại (giỏ hàng trống → 422) không được tính vào bộ đếm rate limit.
    for (let i = 0; i < 3; i += 1)
      expect((await order(u.token)).status).toBe(422);

    // Đặt thành công liên tiếp cho tới đúng ngưỡng tối đa mỗi giờ của tài khoản `u`.
    for (let i = 0; i < ORDER_CREATE_LIMIT_PER_HOUR; i += 1) {
      await fillCart(u.id, [{ variantId, quantity: 1 }]);
      expect((await order(u.token)).status).toBe(201);
    }

    // Lần đặt tiếp theo của `u` phải bị chặn với mã 429 RATE_LIMITED.
    await fillCart(u.id, [{ variantId, quantity: 1 }]);
    const blocked = await order(u.token);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    // Tài khoản khác (`other`) không bị ảnh hưởng bởi hạn mức của `u` và vẫn đặt được 201.
    await fillCart(other.id, [{ variantId, quantity: 1 }]);
    expect((await order(other.token)).status).toBe(201);
  });
});

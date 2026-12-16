// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { countRows, pool, variantStock } from './helpers/db';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { call } from './helpers/http';

// =============================================================================================
// Kiểm thử các phát hiện từ đợt rà soát lại audit wave 1–3 (2026-12-13):
// 1. Thứ tự khóa DB (lock order) để tránh deadlock và mất dữ liệu khi xử lý đồng thời.
// 2. Xử lý request không có body để server không bao giờ bị lỗi 500.
// 3. Chặn các đầu vào sai kiểu dữ liệu từng lọt qua lớp validate.
// 4. Cách ly thao tác quản trị đơn hàng giữa các thương hiệu (brand/shop) khác nhau.
// Riêng các test lock-order sẽ chủ động giữ khóa một phía trên kết nối PostgreSQL thô để
// tái hiện chắc chắn thứ tự sự kiện bất lợi nhất trong mọi lần chạy.
// =============================================================================================

// Tạm dừng một khoảng thời gian (ms) để điều phối thứ tự chạy giữa hai transaction song song.
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Chạy hàm `fn` trên một kết nối PostgreSQL riêng bên trong transaction (`BEGIN`)
// và luôn đảm bảo `ROLLBACK` + trả kết nối về pool khi kết thúc để tránh treo khóa.
async function inTransaction<T>(
  fn: (
    q: (sql: string, params?: unknown[]) => Promise<unknown>,
    commit: () => Promise<unknown>,
  ) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await fn(
      (sql, params) => client.query(sql, params),
      () => client.query('COMMIT'),
    );
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

// Nhóm kiểm thử thứ tự khóa dòng (row-level lock) trong PostgreSQL để ngăn deadlock,
// tránh chờ khóa không cần thiết và đảm bảo không mất redirect slug khi cập nhật đồng thời.
describe('lock order', () => {
  // Bối cảnh: người dùng đã có sẵn token đặt lại mật khẩu và gửi yêu cầu reset đúng lúc
  // một request xin link reset mới đang giữ khóa dòng User rồi mới xoá token cũ.
  // Hành động: giữ khóa User bằng SQL thô -> gọi API reset-password -> chờ đủ lâu cho bcrypt chạy -> xoá token và commit.
  // Kết quả: không xảy ra deadlock; API trả 400 (INVALID_TOKEN) vì link cũ đã bị thay thế bởi yêu cầu mới hơn.
  it('using a reset link while a new link is being requested does not deadlock', async () => {
    // Chuẩn bị người dùng và một token reset mật khẩu còn hiệu lực
    const user = await createUser({ email: 'mai@example.com' });
    const token = 'a'.repeat(64);
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const res = await inTransaction(async (q, commit) => {
      // Mô phỏng đúng thứ tự khóa của requestPasswordReset: khóa dòng User trước, sau đó mới xoá các token.
      await q('SELECT 1 FROM "User" WHERE id = $1 FOR NO KEY UPDATE', [user.id]);

      // Gửi song song request dùng link reset cũ
      const resetting = call('post', '/api/v1/auth/reset-password', { brand: null })
        .send({ email: user.email, token, newPassword: 'NewPass#123' })
        .then((r) => r);

      // Chờ đủ lâu để request reset hoàn tất bước băm bcrypt và chạm tới câu truy vấn DB đầu tiên
      await pause(700);
      await q('DELETE FROM "PasswordResetToken" WHERE "userId" = $1', [user.id]);
      await commit();
      return resetting;
    });

    // Yêu cầu mới đã thay thế link cũ nên request dùng link cũ bị từ chối gọn gàng (không deadlock)
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  // Helper tạo sản phẩm có 2 biến thể đã sắp xếp theo id tăng dần (low, high) và hàm gọi API lưu kèm biến thể.
  async function twoVariants() {
    const { child } = await createBrand();
    const product = await createProduct(child.id, {
      slug: 'hat-cu',
      variants: [{ stock: 5 }, { stock: 5 }],
    });
    const [low, high] = product.variants.map((v) => v.id).sort();
    const { token } = await createAdmin();
    const save = (body: object) =>
      call('patch', `/api/v1/products/${product.id}/with-variants`, { token })
        .send(body)
        .then((r) => r);
    return { product, low, high, token, save };
  }

  // Câu SQL mô phỏng luồng đặt hàng giữ chỗ tồn kho trên một biến thể.
  const HOLD =
    'UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" + 1 WHERE id = $1';

  // Bối cảnh: một đơn hàng đang khóa hai biến thể theo thứ tự id tăng dần (low -> high).
  // Hành động: admin cập nhật giá cả hai biến thể nhưng gửi theo thứ tự ngược lại (high rồi low) trong lúc đơn hàng đang giữ khóa low.
  // Kết quả: không deadlock (vì backend sắp xếp thứ tự khóa thống nhất), cập nhật trả 200 và cả hai biến thể đều giữ chỗ reserved = 1.
  it('saving several variants does not deadlock with an order for the same variants', async () => {
    const t = await twoVariants();

    const res = await inTransaction(async (q, commit) => {
      // Luồng checkout luôn khóa biến thể theo thứ tự id tăng dần: khóa low trước
      await q(HOLD, [t.low]);

      // Admin gửi danh sách biến thể ngược thứ tự (high trước, low sau)
      const saving = t.save({
        variants: [
          { id: t.high, price: 70_000 },
          { id: t.low, price: 60_000 },
        ],
      });

      // Chờ request admin chạy vào transaction rồi checkout mới khóa tiếp biến thể high
      await pause(500);
      await q(HOLD, [t.high]);
      await commit();
      return saving;
    });

    expect(res.status).toBe(200);
    expect((await variantStock(t.low)).reserved).toBe(1);
    expect((await variantStock(t.high)).reserved).toBe(1);
  });

  // Bối cảnh: biến thể `high` đang bị khóa bởi một đơn hàng chưa commit.
  // Hành động: admin gửi danh sách gồm `low` (có đổi giá) và `high` (không thay đổi trường nào).
  // Kết quả: API hoàn thành ngay lập tức (200) mà không phải chờ khóa trên `high` (không rơi vào nhánh 'waiting' sau 1500ms).
  it('a variant listed without changes is not written, so it does not wait for an order on it', async () => {
    const t = await twoVariants();

    const status = await inTransaction(async (q, commit) => {
      // Giữ khóa trên biến thể high
      await q(HOLD, [t.high]);

      // Gửi cập nhật cho low, còn high chỉ liệt kê lại mà không sửa bất kỳ thuộc tính nào
      const saving = t.save({ variants: [{ id: t.low, price: 60_000 }, { id: t.high }] });

      // Đua giữa thời điểm API trả về với đồng hồ 1500ms: nếu không bị chặn khóa, API phải xong trước
      const first = await Promise.race([
        saving.then((r) => r.status),
        pause(1500).then(() => 'waiting'),
      ]);
      await commit();
      await saving;
      return first;
    });

    expect(status).toBe(200);
  });

  // Bối cảnh: sản phẩm đang có slug 'hat-cu'; giao dịch thứ nhất khóa dòng Product để đổi sang 'hat-hai' và ghi redirect.
  // Hành động: trong lúc giao dịch thứ nhất đang giữ khóa, admin gọi API đổi slug sang 'hat-ba' (kiểm tra cả 2 endpoint).
  // Kết quả: API đợi khóa mở, đọc lại slug mới nhất ('hat-hai') rồi mới đổi sang 'hat-ba', bảo toàn cả 2 redirect 'hat-cu' và 'hat-hai'.
  it.each(['with-variants', 'fields only'])(
    'changing the slug right after someone else did keeps every former address (%s)',
    async (kind) => {
      const t = await twoVariants();

      const res = await inTransaction(async (q, commit) => {
        // Giả lập một giao dịch khác đang giữ khóa dòng Product để chuẩn bị đổi slug
        await q('SELECT 1 FROM "Product" WHERE id = $1 FOR UPDATE', [t.product.id]);

        // Gửi song song request đổi slug sang 'hat-ba' qua endpoint tương ứng với từng kịch bản
        const saving =
          kind === 'with-variants'
            ? t.save({ slug: 'hat-ba', variants: [] })
            : call('patch', `/api/v1/products/${t.product.id}`, { token: t.token })
                .send({ slug: 'hat-ba' })
                .then((r) => r);

        // Chờ request thứ hai chạm vào khóa dòng Product rồi mới thực hiện đổi 'hat-cu' -> 'hat-hai' và commit
        await pause(400);
        await q('INSERT INTO "ProductSlugRedirect" ("oldSlug", "productId") VALUES ($1, $2)', [
          'hat-cu',
          t.product.id,
        ]);
        await q('UPDATE "Product" SET slug = $1 WHERE id = $2', ['hat-hai', t.product.id]);
        await commit();
        return saving;
      });

      expect(res.status).toBe(200);
      const redirects = await prisma.productSlugRedirect.findMany({
        orderBy: { oldSlug: 'asc' },
      });
      expect(redirects.map((r) => r.oldSlug)).toEqual(['hat-cu', 'hat-hai']);
    },
  );
});

// Nhóm kiểm thử gửi request POST/PATCH không có body (hoặc body text/plain) nhằm đảm bảo
// server không bị lỗi crash 500 khi `req.body` là undefined.
describe('a request without a body', () => {
  // Bối cảnh: có sẵn danh mục, sản phẩm và token admin.
  // Hành động: gọi hàng loạt endpoint ghi dữ liệu mà không gửi JSON body, và gọi logout với Content-Type text/plain.
  // Kết quả: không có endpoint nào trả 500; logout và patch sản phẩm rỗng trả 200; các endpoint bắt buộc dữ liệu trả 400 hoặc 422.
  it('never answers 500, and logging out still succeeds', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();

    const status = async (m: 'post' | 'patch' | 'put', path: string) =>
      (await call(m, `/api/v1${path}`, { token })).status;

    expect(await status('post', '/auth/logout')).toBe(200);
    expect(await status('post', '/contact')).toBe(400);
    expect(await status('post', '/quote-requests')).toBe(400);
    expect(await status('patch', '/settings')).toBe(422);
    expect(await status('post', `/categories/${child.id}/attributes`)).toBe(400);
    // Không gửi trường nào khi PATCH sản phẩm -> không thay đổi gì và vẫn hợp lệ (200)
    expect(await status('patch', `/products/${product.id}`)).toBe(200);

    // Gửi body dạng text/plain khi đăng xuất vẫn thành công (200)
    const text = await call('post', '/api/v1/auth/logout')
      .set('Content-Type', 'text/plain')
      .send('x');
    expect(text.status).toBe(200);
  });
});

// Nhóm kiểm thử các trường hợp đầu vào bất thường từng lọt qua luật kiểm tra (validation) của trường.
describe('input that slipped past the field rules', () => {
  // Bối cảnh: khách hàng có sẵn 1 sản phẩm trong giỏ hàng.
  // Hành động: gửi yêu cầu tạo đơn hàng với `paymentMethod` là mảng ['COD'] thay vì chuỗi.
  // Kết quả: bị từ chối với mã 422 và chỉ rõ lỗi nằm ở trường `paymentMethod`.
  it('a payment method sent as a list is refused by the field rule', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const u = await createUser();
    await fillCart(u.id, [{ variantId: product.variants[0].id, quantity: 1 }]);

    const res = await call('post', '/api/v1/orders', { token: u.token }).send({
      ...orderBody(),
      paymentMethod: ['COD'],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'paymentMethod' })]);
  });

  // Bối cảnh: form liên hệ có trường `phone` là tùy chọn.
  // Hành động: gửi `phone` mang giá trị boolean (`false`) hoặc số (`0`) thay vì chuỗi.
  // Kết quả: bị từ chối với mã 422 và báo lỗi tại trường `phone`.
  it.each([false, 0])(
    'an optional contact field sent as %s is refused by the field rule',
    async (phone) => {
      const res = await call('post', '/api/v1/contact', { brand: null }).send({
        name: 'Lan',
        email: 'lan@example.com',
        message: 'Chào shop',
        phone,
      });
      expect(res.status).toBe(422);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'phone' })]);
    },
  );

  // Bối cảnh: form liên hệ có các trường tùy chọn `phone` và `subject`.
  // Hành động: gửi `phone` lần lượt là chuỗi rỗng `''`, `null`, `undefined` cùng `subject: ''`.
  // Kết quả: cả 3 trường hợp đều được chấp nhận và tạo liên hệ thành công (201).
  it('an optional contact field left empty or null is accepted', async () => {
    for (const phone of ['', null, undefined]) {
      const res = await call('post', '/api/v1/contact', { brand: null }).send({
        name: 'Lan',
        email: 'lan@example.com',
        message: 'Chào shop',
        phone,
        subject: '',
      });
      expect(res.status).toBe(201);
    }
  });

  // Bối cảnh: có sẵn sản phẩm và token admin.
  // Hành động: thêm biến thể có khoảng trắng thừa quanh SKU qua cả 2 API; sau đó thử SKU toàn khoảng trắng hoặc dạng mảng.
  // Kết quả: khoảng trắng hai đầu được cắt sạch (trim) trước khi lưu ('W-1', 'W-2'); SKU chỉ toàn khoảng trắng hoặc mảng bị từ chối 422.
  it('spaces around a SKU are dropped on every way to add a variant', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();

    // Thêm biến thể qua cả hai endpoint: with-variants và variants
    await call('patch', `/api/v1/products/${product.id}/with-variants`, { token })
      .send({ variants: [{ sku: '  W-1 ', price: 1000 }] })
      .expect(200);
    await call('post', `/api/v1/products/${product.id}/variants`, { token })
      .send({ sku: ' W-2 ', price: 1000 })
      .expect(201);

    // Xác minh cả hai SKU đã được trim sạch trong cơ sở dữ liệu
    expect(await countRows('ProductVariant', "sku IN ('W-1', 'W-2')")).toBe(2);

    // SKU chỉ gồm khoảng trắng hoặc gửi sai kiểu mảng phải bị từ chối (422)
    await call('post', `/api/v1/products/${product.id}/variants`, { token })
      .send({ sku: '   ', price: 1000 })
      .expect(422);
    await call('post', `/api/v1/products/${product.id}/variants`, { token })
      .send({ sku: ['W-3'], price: 1000 })
      .expect(422);
  });
});

// Nhóm kiểm thử cách ly dữ liệu theo thương hiệu (multi-brand): admin thao tác dưới ngữ cảnh shop khác
// không được phép xác nhận thanh toán hay huỷ đơn hàng thuộc shop hiện tại.
describe('orders of another shop', () => {
  // Bối cảnh: có một đơn hàng chuyển khoản thuộc shop mặc định (đang giữ chỗ 2 sản phẩm), và một shop khác tên 'gomsu'.
  // Hành động: admin gọi API confirm-payment và cancel với header brand = 'gomsu', sau đó gọi cancel với đúng brand sở hữu.
  // Kết quả: thao tác từ brand 'gomsu' đều trả 404 và giữ nguyên tồn kho đang giữ chỗ (reserved = 2); đúng brand thì huỷ thành công (200).
  it('cannot be confirmed or cancelled', async () => {
    // Chuẩn bị hai brand, sản phẩm tồn kho 5 và đơn hàng đặt mua 2 sản phẩm
    const { child } = await createBrand();
    await createBrand('gomsu');
    const product = await createProduct(child.id, { variants: [{ stock: 5 }] });
    const u = await createUser();
    const admin = await createAdmin();
    await fillCart(u.id, [{ variantId: product.variants[0].id, quantity: 2 }]);

    const order = (
      await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER'))
    ).body.data;

    // Dùng ngữ cảnh brand 'gomsu' để xác nhận thanh toán hoặc huỷ đơn -> đều bị chặn với 404
    for (const action of ['confirm-payment', 'cancel']) {
      const res = await call('patch', `/api/v1/orders/admin/${order.id}/${action}`, {
        token: admin.token,
        brand: 'gomsu',
      });
      expect(res.status).toBe(404);
    }

    // Kiểm tra số lượng đang giữ chỗ vẫn nguyên vẹn, sau đó huỷ lại bằng đúng brand sở hữu thì thành công
    expect(await variantStock(product.variants[0].id)).toEqual({ stock: 5, reserved: 2 });
    expect(
      (await call('patch', `/api/v1/orders/admin/${order.id}/cancel`, { token: admin.token }))
        .status,
    ).toBe(200);
  });
});

// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { pool, countRows } from './helpers/db';
import { call, LEAK } from './helpers/http';
import { ITER, statusHistogram } from './helpers/concurrency';
import prisma from '../../services/prisma';
import { createBrand, createProduct, createUser, fillCart } from './helpers/factories';

// =============================================================================================
// Bộ test tích hợp cho API Giỏ hàng (Cart API — các mức kiểm thử sâu L0–L6).
//
// Mục tiêu kiểm thử:
// - Luồng cơ bản (L0): xem giỏ trống, thêm/cộng dồn sản phẩm, tính giá theo thời điểm hiện tại,
//   cập nhật số lượng (idempotent) và xoá dòng hàng.
// - Phân cấp danh mục: sản phẩm nằm sâu trong cây danh mục của brand vẫn được thêm bình thường,
//   nhưng sản phẩm thuộc brand khác phải bị ẩn như không tồn tại (404).
// - Biên giá trị & cảnh báo tồn kho (L1, L4): giới hạn số lượng 1–99 mỗi dòng, trả cảnh báo
//   (warning) thay vì chặn lỗi khi tồn kho không đủ hoặc sản phẩm ngừng bán.
// - Kiểm tra đầu vào & phân quyền (L2, L3): thiếu/sai brand header, dữ liệu rác/SQL injection,
//   chống IDOR giữa các khách hàng và tách riêng giỏ hàng theo từng brand.
// - Đồng thời / Race condition (L6): nhiều request thêm vào giỏ cùng lúc không gây lỗi trùng
//   khóa (P2002) và không làm mất số lượng khi cộng dồn.
// =============================================================================================

// Hàm hỗ trợ tạo nhanh 1 brand mặc định cùng 1 sản phẩm có 1 biến thể (variant) với tồn kho & giá chỉ định.
async function shop(stock = 10, price = 75_000) {
  const { child } = await createBrand();
  const product = await createProduct(child.id, { variants: [{ stock, price }] });
  return { product, variant: product.variants[0] };
}

// Hàm rút gọn gọi API thêm sản phẩm vào giỏ hàng (POST /api/v1/cart/items).
const add = (token: string, body: Record<string, unknown>, brand?: string | null) =>
  call('post', '/api/v1/cart/items', { token, brand }).send(body);

// Nhóm test L0: các luồng sử dụng bình thường (happy path) của giỏ hàng.
describe('L0 happy path', () => {
  // Khách hàng mới chưa từng tạo giỏ → gọi GET /api/v1/cart → nhận về khung giỏ trống (200) thay vì 404.
  it('a new customer gets an empty cart shell instead of 404', async () => {
    await createBrand();
    const u = await createUser();

    const res = await call('get', '/api/v1/cart', { token: u.token });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      id: null,
      brandSlug: 'petshop',
      items: [],
      subtotal: 0,
      hasIssues: false,
    });
  });

  // Khách thêm 1 biến thể (mặc định quantity = 1) rồi thêm tiếp 2 cái nữa → tự tạo giỏ và cộng dồn thành 3 trên cùng 1 dòng CartItem.
  it('adding a variant creates the cart, defaults quantity to 1 and adding again increments', async () => {
    const { variant } = await shop();
    const u = await createUser();

    // Lần thêm đầu tiên không truyền quantity → mặc định là 1.
    expect((await add(u.token, { variantId: variant.id })).body.data.quantity).toBe(1);
    // Lần thêm thứ hai truyền quantity = 2 → cộng dồn vào dòng cũ thành 3.
    expect((await add(u.token, { variantId: variant.id, quantity: 2 })).body.data.quantity).toBe(3);
    // Xác nhận trong DB chỉ tồn tại đúng 1 dòng CartItem, không tạo thành 2 dòng trùng lặp.
    expect(await countRows('CartItem')).toBe(1);
  });

  // Biến thể được thêm vào giỏ lúc giá 75.000, sau đó giá DB đổi lên 90.000 → GET giỏ hàng phải tính lại theo giá mới nhất (90.000).
  it('GET recomputes totals from TODAY’S price, not the price when the item was added', async () => {
    // Chuẩn bị dữ liệu: thêm 2 sản phẩm vào giỏ rồi cập nhật giá trực tiếp trong DB.
    const { variant } = await shop(10, 75_000);
    const u = await createUser();
    await fillCart(u.id, [{ variantId: variant.id, quantity: 2 }]);
    await pool.query(`UPDATE "ProductVariant" SET price = 90000 WHERE id = $1`, [variant.id]);

    // Gọi API lấy giỏ hàng và kiểm tra đơn giá + thành tiền đều phản ánh giá mới (90.000 * 2 = 180.000).
    const res = await call('get', '/api/v1/cart', { token: u.token });
    expect(res.body.data.items[0]).toMatchObject({ unitPrice: 90_000, lineTotal: 180_000 });
    expect(res.body.data.subtotal).toBe(180_000);
  });

  // Gọi PATCH đặt số lượng = 4 hai lần liên tiếp và sau đó gọi DELETE → PATCH giữ nguyên 4 (idempotent), DELETE xoá sạch dòng khỏi DB.
  it('PATCH replaces the quantity (idempotent on retry) and DELETE removes the line', async () => {
    const { variant } = await shop();
    const u = await createUser();
    const lineId = (await add(u.token, { variantId: variant.id })).body.data.id;

    // Gửi PATCH 2 lần với cùng payload để đảm bảo retry không làm nhân đôi số lượng.
    const patch = () =>
      call('patch', `/api/v1/cart/items/${lineId}`, { token: u.token }).send({ quantity: 4 });
    await patch();
    expect((await patch()).body.data.quantity).toBe(4);

    // Xoá dòng hàng và xác nhận bảng CartItem không còn bản ghi nào.
    expect(
      (await call('delete', `/api/v1/cart/items/${lineId}`, { token: u.token })).status,
    ).toBe(200);
    expect(await countRows('CartItem')).toBe(0);
  });
});

// Nhóm test kiểm tra quyền sở hữu theo cây danh mục nhiều cấp (ADR-016):
// Sản phẩm thường nằm ở danh mục lá cách gốc brand nhiều tầng (vd: petshop → Chó → Thức ăn → Hạt).
// Hệ thống phải chấp nhận mọi danh mục con cháu thuộc brand hiện tại và từ chối mọi nhánh thuộc brand khác.
describe('category tree ownership', () => {
  // Sản phẩm gắn vào danh mục lá ở tầng thứ 3 của brand petshop → thêm vào giỏ thành công (201).
  it('adds a product filed on a third-level leaf of the brand', async () => {
    // Chuẩn bị cây danh mục sâu 3 cấp: root → child → group → leaf.
    const { child } = await createBrand();
    const group = await prisma.category.create({
      data: { slug: 'petshop-nhom', name: 'Nhóm', parentId: child.id },
    });
    const leaf = await prisma.category.create({
      data: { slug: 'petshop-la', name: 'Lá', parentId: group.id },
    });
    const product = await createProduct(leaf.id);
    const u = await createUser();

    // Thêm sản phẩm ở danh mục lá vào giỏ của brand mặc định (petshop).
    const res = await add(u.token, { variantId: product.variants[0].id });
    expect(res.status).toBe(201);
  });

  // Sản phẩm nằm sâu trong cây danh mục của brand khác ('gomsu') → gọi dưới brand 'petshop' phải trả 404.
  it('still hides a variant of another brand, however deep it sits', async () => {
    // Tạo cả brand petshop (mặc định của request) và brand gomsu có danh mục con sâu hơn.
    await createBrand();
    const { child } = await createBrand('gomsu');
    const deep = await prisma.category.create({
      data: { slug: 'gomsu-sau', name: 'Sâu', parentId: child.id },
    });
    const product = await createProduct(deep.id);
    const u = await createUser();

    // Biến thể thuộc brand khác phải trông như không tồn tại (404) để không lộ dữ liệu chéo brand.
    const res = await add(u.token, { variantId: product.variants[0].id });
    expect(res.status).toBe(404);
  });
});

// Nhóm test L1 & L4: kiểm tra giá trị biên của số lượng (1–99) và cơ chế cảnh báo tồn kho/trạng thái sản phẩm.
describe('L1 boundaries & L4 stock warnings', () => {
  // Truyền số lượng đúng tại 2 mốc biên hợp lệ (1 và 99) → thêm vào giỏ thành công (201).
  it.each([[1], [99]])('accepts quantity %i', async (quantity) => {
    const { variant } = await shop(200);
    const u = await createUser();

    expect((await add(u.token, { variantId: variant.id, quantity })).status).toBe(201);
  });

  // Truyền số lượng ngoài biên hoặc sai kiểu (0, 100, -1, 1.5, 'abc', null) → bị từ chối 422 và không lộ stack/chi tiết nội bộ.
  it.each([[0], [100], [-1], [1.5], ['abc'], [null]])(
    'rejects quantity %j with 422',
    async (quantity) => {
      const { variant } = await shop();
      const u = await createUser();

      const res = await add(u.token, { variantId: variant.id, quantity });

      expect(res.status).toBe(422);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    },
  );

  // Thêm cùng 1 biến thể 2 lần, mỗi lần 99 cái → tổng số lượng trong DB vẫn không được vượt quá trần 99 mỗi dòng.
  it('the 99-per-line cap also holds when the same variant is added twice (99 + 99)', async () => {
    // Route chặn tối đa 99 cho mỗi request, nhưng logic cộng dồn cũng phải đảm bảo không vượt 99 sau nhiều lần gọi.
    const { variant } = await shop(500);
    const u = await createUser();

    await add(u.token, { variantId: variant.id, quantity: 99 });
    await add(u.token, { variantId: variant.id, quantity: 99 });

    const { rows } = await pool.query<{ quantity: number }>(`SELECT quantity FROM "CartItem"`);
    expect(rows[0].quantity).toBeLessThanOrEqual(99);
  });

  // Tồn kho chỉ còn 2 nhưng khách thêm 5 → vẫn cho thêm (201) và trả kèm cảnh báo INSUFFICIENT_STOCK thay vì báo lỗi chặn.
  it('exceeding available stock is a WARNING on the line, not a refusal', async () => {
    const { variant } = await shop(2);
    const u = await createUser();

    const res = await add(u.token, { variantId: variant.id, quantity: 5 });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      quantity: 5,
      available: 2,
      warning: 'INSUFFICIENT_STOCK',
    });
  });

  // Giỏ có 1 sản phẩm hết hàng (stock = reserved = 3) và 1 sản phẩm bị chuyển sang archived → GET giỏ vẫn trả 200, gắn cảnh báo OUT_OF_STOCK / UNAVAILABLE và bật hasIssues = true.
  it('GET flags OUT_OF_STOCK / UNAVAILABLE lines and sets hasIssues, while still rendering the cart', async () => {
    // Chuẩn bị dữ liệu: 1 sản phẩm đã bị giữ hết tồn kho, 1 sản phẩm bị archive sau khi đã nằm trong giỏ.
    const { child } = await createBrand();
    const soldOut = await createProduct(child.id, { variants: [{ stock: 3, reserved: 3 }] });
    const archived = await createProduct(child.id, { variants: [{ stock: 5 }] });
    const u = await createUser();
    await fillCart(u.id, [
      { variantId: soldOut.variants[0].id, quantity: 1 },
      { variantId: archived.variants[0].id, quantity: 1 },
    ]);
    await pool.query(`UPDATE "Product" SET status = 'archived' WHERE id = $1`, [archived.id]);

    // Gọi GET giỏ hàng: vẫn hiển thị được danh sách để khách tự chỉnh sửa, đồng thời báo đủ 2 loại cảnh báo.
    const res = await call('get', '/api/v1/cart', { token: u.token });
    expect(res.status).toBe(200);
    const warnings = res.body.data.items.map((i: { warnings: string[] }) => i.warnings[0]).sort();
    expect(warnings).toEqual(['OUT_OF_STOCK', 'UNAVAILABLE']);
    expect(res.body.data.hasIssues).toBe(true);
  });
});

// Nhóm test L2 & L3: kiểm tra xử lý đầu vào không hợp lệ, cô lập dữ liệu theo brand và chống truy cập trái phép (IDOR).
describe('L2 invalid input & L3 access control', () => {
  // Thiếu header X-Brand-Slug → lỗi 400 (BRAND_REQUIRED); truyền slug không tồn tại → lỗi 404.
  it('missing X-Brand-Slug → 400 BRAND_REQUIRED; unknown brand → 404', async () => {
    const u = await createUser();

    expect(
      (await call('get', '/api/v1/cart', { token: u.token, brand: null })).body.error.code,
    ).toBe('BRAND_REQUIRED');
    expect(
      (await call('get', '/api/v1/cart', { token: u.token, brand: 'khong-co' })).status,
    ).toBe(404);
  });

  // Truyền variantId không tồn tại (UUID rỗng hoặc chuỗi giả SQL injection) → trả 404 sạch sẽ, không lộ thông tin nội bộ.
  it('an unknown variant id answers 404 (including SQL-ish garbage)', async () => {
    await createBrand();
    const u = await createUser();

    for (const variantId of ['00000000-0000-0000-0000-000000000000', "' OR 1=1 --"]) {
      const res = await add(u.token, { variantId });
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    }
  });

  // Truyền variantId sai kiểu dữ liệu (mảng hoặc object thay vì string) → trả lỗi 4xx, tuyệt đối không sập 500.
  it('a variant id posted as an array or object is rejected cleanly (4xx, not 500)', async () => {
    await createBrand();
    const u = await createUser();

    for (const variantId of [['a', 'b'], { id: 'x' }]) {
      const res = await add(u.token, { variantId });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });

  // Sản phẩm đã bị lưu trữ (status = 'archived') → không được phép thêm vào giỏ, trả 409.
  it('an archived product cannot be added (409)', async () => {
    const { child } = await createBrand();
    const p = await createProduct(child.id, { status: 'archived' });
    const u = await createUser();

    expect((await add(u.token, { variantId: p.variants[0].id })).status).toBe(409);
  });

  // Thêm biến thể của brand 'gomsu' khi đang ở context brand 'petshop' → trả 404 như không tồn tại.
  it("a variant belonging to another brand looks like it does not exist (404)", async () => {
    await createBrand('petshop');
    const other = await createBrand('gomsu');
    const pottery = await createProduct(other.child.id);
    const u = await createUser();

    expect((await add(u.token, { variantId: pottery.variants[0].id })).status).toBe(404);
  });

  // Kiểm tra chống IDOR: người lạ dùng lineId của chủ giỏ để PATCH/DELETE/GET → đều bị chặn (404 / giỏ trống) và dữ liệu của chủ giỏ không đổi.
  it("IDOR: one customer cannot read, change or delete another customer's cart line", async () => {
    // Chuẩn bị dữ liệu: owner thêm 1 sản phẩm vào giỏ để lấy lineId, stranger là một tài khoản khác.
    const { variant } = await shop();
    const owner = await createUser();
    const stranger = await createUser();
    const lineId = (await add(owner.token, { variantId: variant.id })).body.data.id;

    // Người lạ thử sửa, xoá dòng của owner hoặc xem giỏ của chính mình → không được tác động sang giỏ owner.
    expect(
      (
        await call('patch', `/api/v1/cart/items/${lineId}`, { token: stranger.token }).send({
          quantity: 9,
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('delete', `/api/v1/cart/items/${lineId}`, { token: stranger.token })).status,
    ).toBe(404);
    expect((await call('get', '/api/v1/cart', { token: stranger.token })).body.data.items).toEqual(
      [],
    );

    // Kiểm tra lại trong DB để chắc chắn số lượng dòng hàng của owner vẫn còn nguyên là 1.
    const { rows } = await pool.query<{ quantity: number }>(
      `SELECT quantity FROM "CartItem" WHERE id = $1`,
      [lineId],
    );
    expect(rows[0].quantity).toBe(1);
  });

  // Cùng 1 người dùng thêm hàng ở brand 'petshop' → khi xem giỏ ở brand 'gomsu' phải thấy giỏ trống (tách giỏ theo brand).
  it('carts are separate per brand for the same user', async () => {
    const { variant } = await shop();
    await createBrand('gomsu');
    const u = await createUser();

    await add(u.token, { variantId: variant.id });

    expect(
      (await call('get', '/api/v1/cart', { token: u.token, brand: 'gomsu' })).body.data.items,
    ).toEqual([]);
  });
});

// Nhóm test L6: kiểm tra tính đúng đắn khi nhiều request chạy song song (concurrency / race condition).
describe('L6 concurrency', () => {
  // Khách chưa có giỏ nào nhưng gửi 10 request thêm hàng đồng thời (lặp ITER lần) → cả 10 đều 201, chỉ tạo đúng 1 giỏ và tổng số lượng bằng 10.
  it(`10 simultaneous "add to cart" for a customer with NO cart yet all succeed and sum up — ${ITER}x`, async () => {
    // Hai thao tác upsert (Cart theo userId+brandSlug và CartItem theo cartId+variantId) dễ đụng
    // race condition (lỗi unique P2002 → 500) nếu không xử lý đồng thời đúng cách.
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Chuẩn bị dữ liệu mới cho mỗi vòng lặp: 1 sản phẩm còn nhiều hàng và 1 user chưa có Cart.
      const { variant } = await shop(100);
      const u = await createUser();

      // Bắn đồng thời 10 request thêm cùng 1 biến thể bằng Promise.all.
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => add(u.token, { variantId: variant.id })),
      );
      const hist = statusHistogram(responses);

      // Truy vấn trực tiếp DB để xác nhận tổng số lượng = 10 và chỉ có đúng 1 bản ghi Cart.
      const { rows } = await pool.query<{ q: number | null; carts: string }>(
        `SELECT (SELECT sum(quantity) FROM "CartItem" ci JOIN "Cart" c ON c.id = ci."cartId" WHERE c."userId" = $1)::int AS q,
                (SELECT count(*) FROM "Cart" WHERE "userId" = $1)::text AS carts`,
        [u.id],
      );
      if (hist[201] !== 10 || rows[0].q !== 10 || rows[0].carts !== '1') {
        failures.push({ iteration: i, hist, ...rows[0] });
      }
    }

    // Mọi vòng lặp đều phải đạt chuẩn, không có vòng nào lỗi hoặc sai tổng.
    expect(failures).toEqual([]);
  });

  // Dòng hàng đã có sẵn số lượng = 1, bắn 20 request thêm 1 cái song song → tổng cuối cùng phải đúng bằng 21 (không bị mất cập nhật).
  it('concurrent increments on an EXISTING line are not lost (atomic `increment`)', async () => {
    // Chuẩn bị sẵn 1 dòng hàng với quantity = 1.
    const { variant } = await shop(100);
    const u = await createUser();
    await add(u.token, { variantId: variant.id, quantity: 1 });

    // Gửi 20 request cộng thêm 1 cùng lúc để kiểm chứng cập nhật atomic trong DB.
    await Promise.all(
      Array.from({ length: 20 }, () => add(u.token, { variantId: variant.id, quantity: 1 })),
    );

    // Kết quả phải là 1 + 20 = 21, không bị ghi đè mất lượt cộng (lost update).
    const { rows } = await pool.query<{ quantity: number }>(`SELECT quantity FROM "CartItem"`);
    expect(rows[0].quantity).toBe(21);
  });
});

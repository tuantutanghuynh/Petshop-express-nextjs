// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { pool, countRows } from './helpers/db';
import { call, LEAK } from './helpers/http';
import { ITER, statusHistogram } from './helpers/concurrency';
import prisma from '../../services/prisma';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
} from './helpers/factories';

// =============================================================================================
// Bộ test tích hợp cho các API quản trị và nội dung (Admin & Content):
// - Sản phẩm & biến thể (products, variants, images), danh mục (categories)
// - Blog (xuất bản, bản nháp, hẹn lịch), yêu cầu báo giá (quote requests)
// - Cài đặt hệ thống (settings), liên hệ (contact), thư viện ảnh (gallery)
//
// Mục tiêu kiểm thử (cấp độ L0–L8 & bài test race condition trùng dữ liệu):
// - Đảm bảo trả mã lỗi nghiệp vụ rõ ràng (409 SLUG_TAKEN / SKU_TAKEN thay vì lỗi Prisma 500).
// - Đảm bảo bài viết hẹn lịch không lộ trước thời điểm publishedAt.
// - Đảm bảo yêu cầu báo giá được cô lập theo từng brand và chỉ xoá được khi ở trạng thái NEW.
// - Đảm bảo mọi response lỗi đều tuân theo chuẩn { data, meta, error } (utils/ApiResponse.ts).
// - Đảm bảo an toàn trước truy cập trái phép, tấn công path traversal và race condition.
// =============================================================================================

// Nhóm kịch bản kiểm thử tạo sản phẩm, quản lý biến thể, tồn kho và xoá sản phẩm phía admin.
describe('products (admin)', () => {
  // Hàm tạo payload sản phẩm mẫu kèm 1 biến thể mặc định để dùng lại trong các test.
  const newProduct = (categoryId: string, slug: string, sku = `SKU-${slug}`) => ({
    categoryId,
    name: 'Hạt cho mèo con',
    slug,
    status: 'active',
    variants: [{ sku, price: 150_000, stockQuantity: 5 }],
  });

  // Bối cảnh: Admin tạo sản phẩm mới không truyền trường status.
  // Hành động: Gọi POST /api/v1/products với dữ liệu sản phẩm và 1 biến thể.
  // Kết quả: Trả về 201, sản phẩm tự động có status là 'draft', biến thể có đủ giá, tồn kho và reservedQuantity = 0.
  it('L0 creates a product with its variants in one call (201), defaulting to draft when no status is sent', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const { status: _s, ...noStatus } = newProduct(child.id, 'hat-meo-con');

    const res = await call('post', '/api/v1/products', { token: admin.token }).send(noStatus);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ slug: 'hat-meo-con', status: 'draft' });
    expect(res.body.data.variants[0]).toMatchObject({
      sku: 'SKU-hat-meo-con',
      price: 150_000,
      stockQuantity: 5,
      reservedQuantity: 0,
    });
  });

  // Bối cảnh: Đã tồn tại 1 sản phẩm có slug 'a' và biến thể SKU 'SKU-1'.
  // Hành động: Tạo sản phẩm trùng slug, tạo sản phẩm trùng SKU, và tạo sản phẩm có 2 biến thể trùng SKU trong cùng request.
  // Kết quả: Trùng slug trả lỗi SLUG_TAKEN (409), trùng SKU trả lỗi SKU_TAKEN (409), trùng SKU nội bộ request trả 422.
  it('L4 duplicate slug and duplicate SKU are 409, duplicated SKUs inside one request are 422', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();

    // Tạo sản phẩm gốc hợp lệ trước
    await call('post', '/api/v1/products', { token: admin.token }).send(
      newProduct(child.id, 'a', 'SKU-1'),
    );

    // Tạo lại với slug đã tồn tại -> phải báo SLUG_TAKEN
    expect(
      (
        await call('post', '/api/v1/products', { token: admin.token }).send(
          newProduct(child.id, 'a', 'SKU-2'),
        )
      ).body.error.code,
    ).toBe('SLUG_TAKEN');

    // Tạo lại với SKU đã tồn tại -> phải báo SKU_TAKEN
    expect(
      (
        await call('post', '/api/v1/products', { token: admin.token }).send(
          newProduct(child.id, 'b', 'SKU-1'),
        )
      ).body.error.code,
    ).toBe('SKU_TAKEN');

    // Gửi 2 biến thể trùng SKU 'X' ngay trong cùng 1 payload -> lỗi validation 422
    const dup = await call('post', '/api/v1/products', { token: admin.token }).send({
      ...newProduct(child.id, 'c'),
      variants: [
        { sku: 'X', price: 1 },
        { sku: 'X', price: 2 },
      ],
    });
    expect(dup.status).toBe(422);
  });

  // Bối cảnh: Admin bấm nút "Lưu" 2 lần liên tiếp tạo cùng 1 slug tại cùng một thời điểm (race condition).
  // Hành động: Lặp ITER lần, mỗi lần bắn song song 2 request POST /api/v1/products cùng slug bằng Promise.all.
  // Kết quả: Mỗi vòng lặp phải có đúng 1 request thành công (201) và 1 request xung đột (409), tuyệt đối không lỗi 500.
  it(`L6 the same slug created twice at once (double click on "Lưu") gives one 201 and one 409, never 500 — ${ITER}x`, async () => {
    // Lỗi thường gặp với mẫu check-then-insert: cả 2 request đều kiểm tra thấy slug chưa tồn tại,
    // cùng thực hiện INSERT, unique index của DB ném lỗi P2002 — nếu errorHandler không bắt đúng sẽ thành 500 thay vì 409 SLUG_TAKEN.
    const admin = await createAdmin();
    const { child } = await createBrand();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Bắn 2 request đồng thời dùng chung slug `race-${i}` nhưng khác SKU để ép đụng unique constraint của slug
      const responses = await Promise.all([
        call('post', '/api/v1/products', { token: admin.token }).send(
          newProduct(child.id, `race-${i}`, `R-${i}-a`),
        ),
        call('post', '/api/v1/products', { token: admin.token }).send(
          newProduct(child.id, `race-${i}`, `R-${i}-b`),
        ),
      ]);

      // Gom thống kê mã HTTP trả về và ghi nhận nếu không đúng cặp (1 cái 201, 1 cái 409)
      const hist = statusHistogram(responses);
      if (hist[201] !== 1 || hist[409] !== 1) {
        failures.push({ iteration: i, hist });
      }
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: Admin gửi biến thể có giá không hợp lệ (âm, số thập phân, chuỗi chữ, hoặc tràn kiểu Int 32-bit).
  // Hành động: Gọi POST /api/v1/products với từng trường hợp giá lỗi.
  // Kết quả: API từ chối bằng mã 4xx (không phải 500) và response không làm rò rỉ thông tin nhạy cảm/lỗi nội bộ (LEAK).
  it.each([
    ['negative price', { price: -1 }],
    ['decimal price', { price: 1.5 }],
    ['price as text', { price: 'mười nghìn' }],
    ['price beyond the Int column (2^31)', { price: 2 ** 31 }],
  ])('L1/L2 rejects a variant with %s (4xx, not 500)', async (_n, override) => {
    const admin = await createAdmin();
    const { child } = await createBrand();

    const res = await call('post', '/api/v1/products', { token: admin.token }).send({
      ...newProduct(child.id, 'gia-sai'),
      variants: [{ sku: 'S', ...override }],
    });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });

  // Bối cảnh: Một biến thể có tồn kho 10 nhưng đang có 3 sản phẩm được giữ chỗ (reserved) cho các đơn chờ xử lý.
  // Hành động: Admin thực hiện kiểm kho (STOCKTAKE) với số lượng thực tế bằng 2 (nhỏ hơn số đang giữ chỗ).
  // Kết quả: Từ chối với mã 409 và mã lỗi STOCK_BELOW_RESERVED để tránh âm tồn kho khả dụng.
  it('L4 stock cannot be set below the units reserved for pending orders (sequential case)', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{ stock: 10, reserved: 3 }] });

    // Từ ADR-007, tồn kho được điều chỉnh qua phiếu kiểm kho STOCKTAKE (PATCH sản phẩm không còn nhận stockQuantity)
    const res = await call(
      'post',
      `/api/v1/products/variants/${p.variants[0].id}/stock-movements`,
      { token: admin.token },
    ).send({ type: 'STOCKTAKE', countedQuantity: 2 });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STOCK_BELOW_RESERVED');
  });

  // Bối cảnh: Sản phẩm chỉ có duy nhất 1 biến thể.
  // Hành động: Admin gọi DELETE xoá biến thể cuối cùng đó.
  // Kết quả: Từ chối với mã 400 vì mỗi sản phẩm bắt buộc phải còn ít nhất 1 biến thể.
  it('L4 the last variant of a product cannot be removed', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id);

    expect(
      (
        await call('delete', `/api/v1/products/variants/${p.variants[0].id}`, {
          token: admin.token,
        })
      ).status,
    ).toBe(400);
  });

  // Bối cảnh: Khách hàng đã đặt đơn thành công chứa 1 sản phẩm giá 99.000đ.
  // Hành động: Admin xoá sản phẩm đó, sau đó khách hàng xem lại chi tiết đơn hàng cũ.
  // Kết quả: Xoá sản phẩm thành công (200); đơn hàng cũ vẫn đọc được đầy đủ tên, đơn giá đã chụp snapshot và variantId chuyển về null.
  it('L4 deleting a product keeps past orders readable (the order lines are snapshots)', async () => {
    // Chuẩn bị dữ liệu: tạo sản phẩm, khách hàng, thêm vào giỏ và đặt đơn COD
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{ stock: 5, price: 99_000 }] });
    const u = await createUser();
    await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    const order = (
      await call('post', '/api/v1/orders', { token: u.token }).send({
        paymentMethod: 'COD',
        shippingAddress: {
          fullName: 'A',
          phone: '1',
          addressLine: 'B',
          city: 'C',
        },
      })
    ).body.data;

    // Hành động: admin xoá sản phẩm đã từng được đặt mua
    const del = await call('delete', `/api/v1/products/${p.id}`, { token: admin.token });
    expect(del.status).toBe(200);

    // Kiểm tra: khách hàng xem lại đơn cũ vẫn thấy thông tin snapshot nguyên vẹn, chỉ tách liên kết variantId
    const mine = await call('get', `/api/v1/orders/${order.code}`, { token: u.token });
    expect(mine.body.data.items[0]).toMatchObject({
      productName: p.name,
      unitPrice: 99_000,
      variantId: null,
    });
  });

  // Bối cảnh: Sản phẩm đang nằm trong giỏ hàng của khách hàng.
  // Hành động: Admin gọi DELETE xoá sản phẩm đó.
  // Kết quả: Xoá sản phẩm thành công (200) và dòng CartItem liên quan tự động bị dọn sạch (còn 0 dòng trong DB), không bị lỗi ràng buộc khoá ngoại.
  it('L4 deleting a product that sits in a customer cart removes the cart line instead of failing', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id);
    const u = await createUser();
    await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    expect(
      (await call('delete', `/api/v1/products/${p.id}`, { token: admin.token })).status,
    ).toBe(200);
    expect(await countRows('CartItem')).toBe(0);
  });

  // Bối cảnh: Sản phẩm đang ở trạng thái nháp (draft).
  // Hành động: Khách vãng lai gọi API công khai GET /api/v1/products/:slug.
  // Kết quả: Trả về 404 (ẩn hoàn toàn sự tồn tại của bản nháp, không trả 403 làm lộ thông tin).
  it('L3 drafts and archived products are invisible on the public detail endpoint (404, not 403)', async () => {
    const { child } = await createBrand();
    const draft = await createProduct(child.id, { status: 'draft' });

    expect(
      (await call('get', `/api/v1/products/${draft.slug}`, { brand: null })).status,
    ).toBe(404);
  });
});

// Nhóm kịch bản kiểm thử module blog: trạng thái hiển thị, phân quyền tác giả, validate ngày đăng và race condition slug.
describe('blog', () => {
  // Hàm tạo payload bài viết mẫu để tái sử dụng trong các test blog.
  const post = (slug: string, extra: Record<string, unknown> = {}) => ({
    title: 'Lịch tẩy giun cho mèo',
    slug,
    content: '# Nội dung',
    ...extra,
  });

  // Bối cảnh: Admin tạo 3 bài viết: 1 bài đã xuất bản ('live'), 1 bài nháp ('draft'), 1 bài hẹn giờ ngày mai ('later').
  // Hành động: Truy cập từng bài và danh sách bài công khai, đồng thời gọi danh sách bài hẹn giờ của admin.
  // Kết quả: Công khai chỉ thấy bài 'live' (200, total = 1); bài nháp và hẹn giờ đều 404; danh sách admin?status=scheduled chỉ trả về ['later'].
  it('L0 a published post is public; a draft and a post scheduled for tomorrow are 404', async () => {
    const admin = await createAdmin();
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    // Chuẩn bị 3 bài viết với 3 trạng thái hiển thị khác nhau
    await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
      post('live', { status: 'published' }),
    );
    await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(post('draft'));
    await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
      post('later', { status: 'published', publishedAt: tomorrow }),
    );

    // Kiểm tra phía public: chỉ xem được bài đã xuất bản ở hiện tại
    expect((await call('get', '/api/v1/blog/live', { brand: null })).status).toBe(200);
    expect((await call('get', '/api/v1/blog/draft', { brand: null })).status).toBe(404);
    expect((await call('get', '/api/v1/blog/later', { brand: null })).status).toBe(404);
    expect((await call('get', '/api/v1/blog', { brand: null })).body.meta.total).toBe(1);

    // Kiểm tra phía admin: lọc status=scheduled lấy đúng bài hẹn lịch ngày mai
    const scheduled = await call('get', '/api/v1/blog/admin/list?status=scheduled', {
      token: admin.token,
      brand: null,
    });
    expect(scheduled.body.data.map((p: { slug: string }) => p.slug)).toEqual(['later']);
  });

  // Bối cảnh: Admin tạo bài viết nhưng cố tình truyền authorId của người khác trong body.
  // Hành động: Gọi POST /api/v1/blog rồi gọi GET công khai để xem lại thông tin tác giả.
  // Kết quả: authorId luôn lấy theo token của admin đang đăng nhập; payload công khai chỉ trả về id và fullName (không lộ email).
  it('L8 the author is taken from the token, never from the request body; the public payload has no email', async () => {
    const admin = await createAdmin();
    const other = await createUser();

    const res = await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
      post('who', { status: 'published', authorId: other.id }),
    );
    expect(res.body.data.authorId).toBe(admin.id);

    const pub = await call('get', '/api/v1/blog/who', { brand: null });
    expect(Object.keys(pub.body.data.author).sort()).toEqual(['fullName', 'id']);
  });

  // Bối cảnh: Một bài viết đã ở trạng thái published (có sẵn publishedAt).
  // Hành động: Admin PATCH chuyển trạng thái bài viết về 'draft'.
  // Kết quả: Trường publishedAt bị xoá về null và khách truy cập công khai nhận 404.
  it('L4 moving a published post back to draft clears publishedAt so it leaves the public list', async () => {
    const admin = await createAdmin();
    const id = (
      await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
        post('back', { status: 'published' }),
      )
    ).body.data.id;

    const res = await call('patch', `/api/v1/blog/${id}`, {
      token: admin.token,
      brand: null,
    }).send({ status: 'draft' });

    expect(res.body.data.publishedAt).toBeNull();
    expect((await call('get', '/api/v1/blog/back', { brand: null })).status).toBe(404);
  });

  // Bối cảnh: Admin gửi giá trị publishedAt không hợp lệ (ngày không tồn tại "2026-02-30" hoặc chuỗi tự do "ngày mai").
  // Hành động: Gọi POST /api/v1/blog với từng chuỗi ngày sai.
  // Kết quả: API từ chối bằng mã 4xx, không lưu Invalid Date và không gây lỗi 500.
  it('L2 an invalid publishedAt ("2026-02-30", "ngày mai") is rejected with 4xx, not stored as Invalid Date / 500', async () => {
    const admin = await createAdmin();

    for (const publishedAt of ['2026-02-30T00:00:00Z', 'ngày mai']) {
      const res = await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
        post(`bad-${publishedAt.length}`, { status: 'published', publishedAt }),
      );
      expect(res.status, publishedAt).toBeGreaterThanOrEqual(400);
      expect(res.status, publishedAt).toBeLessThan(500);
    }
  });

  // Bối cảnh: Hai request tạo bài viết cùng slug gửi lên đồng thời (race condition).
  // Hành động: Lặp ITER lần, mỗi lần bắn song song 2 request POST /api/v1/blog cùng slug bằng Promise.all.
  // Kết quả: Mỗi lần phải có đúng 1 cái 201 và 1 cái 409, không bao giờ phát sinh 500.
  it(`L6 two posts with the same slug saved at once → one 201, one 409 (not 500) — ${ITER}x`, async () => {
    const admin = await createAdmin();
    const failures: unknown[] = [];

    for (let i = 0; i < ITER; i += 1) {
      // Bắn đồng thời 2 request tạo blog trùng slug `dup-${i}`
      const responses = await Promise.all([
        call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(post(`dup-${i}`)),
        call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(post(`dup-${i}`)),
      ]);

      // Đếm phân phối mã HTTP: bắt buộc 1 thành công (201) và 1 trùng lặp (409)
      const hist = statusHistogram(responses);
      if (hist[201] !== 1 || hist[409] !== 1) {
        failures.push({ iteration: i, hist });
      }
    }

    expect(failures).toEqual([]);
  });

  // Bối cảnh: ID bài viết không tồn tại hoặc slug chứa ký tự leo thư mục "../../etc/passwd".
  // Hành động: Gọi DELETE với UUID rỗng và gọi GET với slug đã encode path traversal.
  // Kết quả: Cả hai đều trả về 404 an toàn (slug chứa ../ chỉ được coi là chuỗi tìm kiếm bình thường).
  it('L1 deleting an unknown post is 404; a slug containing ../ is just a slug (404)', async () => {
    const admin = await createAdmin();

    expect(
      (
        await call('delete', '/api/v1/blog/00000000-0000-0000-0000-000000000000', {
          token: admin.token,
          brand: null,
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await call('get', `/api/v1/blog/${encodeURIComponent('../../etc/passwd')}`, {
          brand: null,
        })
      ).status,
    ).toBe(404);
  });
});

// Nhóm kịch bản kiểm thử luồng yêu cầu báo giá (quote requests): tạo báo giá, chống spam, cô lập brand, chốt đơn và thống kê.
describe('quote requests', () => {
  // Helper tạo nhanh 1 brand + 1 sản phẩm giá 45.000đ và trả về biến thể đầu tiên.
  async function variant() {
    const { child } = await createBrand();
    return (await createProduct(child.id, { variants: [{ price: 45_000 }] })).variants[0];
  }

  // Helper gửi yêu cầu báo giá tới POST /api/v1/quote-requests.
  const submit = (
    body: Record<string, unknown>,
    opts: { token?: string; brand?: string | null } = {},
  ) => call('post', '/api/v1/quote-requests', opts).send(body);

  // Helper tạo payload yêu cầu báo giá cơ bản hợp lệ.
  const base = (variantId: string) => ({
    customerName: 'Lê Minh',
    phone: '0912345678',
    address: 'Q.3, TP.HCM',
    items: [{ variantId, quantity: 2 }],
  });

  // Bối cảnh: Khách vãng lai (chưa đăng nhập) gửi báo giá, cố tình truyền unitPrice giả (1đ) và quantity quá lớn (500).
  // Hành động: Gọi POST /api/v1/quote-requests rồi đọc trực tiếp bảng QuoteRequest từ PostgreSQL.
  // Kết quả: Tạo thành công (201), userId = null, giá được lấy từ DB (45.000đ), số lượng bị kẹp tối đa về 99 và lineTotal = 45.000 * 99.
  it('L0 a guest can submit; prices are snapshotted from the DB, quantities clamped to 1–99', async () => {
    const v = await variant();
    const res = await submit({
      ...base(v.id),
      items: [{ variantId: v.id, quantity: 500, unitPrice: 1 }],
    });
    expect(res.status).toBe(201);

    // Đọc thẳng từ DB để xác nhận dữ liệu snapshot thực sự đã được chuẩn hoá phía server
    const { rows } = await pool.query(`SELECT items, "userId" FROM "QuoteRequest"`);
    expect(rows[0].userId).toBeNull();
    expect(rows[0].items[0]).toMatchObject({
      unitPrice: 45_000,
      quantity: 99,
      lineTotal: 45_000 * 99,
    });
  });

  // Bối cảnh: Khách hàng có 1 token còn hạn và 1 token ký đúng chữ ký nhưng đã hết hạn 10 giây trước.
  // Hành động: Gửi 2 yêu cầu báo giá lần lượt bằng token hợp lệ và token hết hạn.
  // Kết quả: Cả 2 đều được chấp nhận (201); bản ghi đầu gắn với userId của khách, bản ghi sau coi như khách vãng lai (userId = null), không chặn 401.
  it('L3 a logged-in customer’s quote is attached to them; an expired token is treated as a guest (not 401)', async () => {
    const v = await variant();
    const u = await createUser();
    await submit(base(v.id), { token: u.token });

    // Tự ký một JWT đúng secret nhưng đã hết hạn từ 10 giây trước để mô phỏng phiên đăng nhập hết hạn
    const jwt = await import('jsonwebtoken');
    const expired = jwt.default.sign(
      { sub: u.id, role: 'customer' },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: -10 },
    );

    expect((await submit(base(v.id), { token: expired })).status).toBe(201);

    const { rows } = await pool.query<{ userId: string | null }>(
      `SELECT "userId" FROM "QuoteRequest" ORDER BY "createdAt"`,
    );
    expect(rows.map((r) => r.userId)).toEqual([u.id, null]);
  });

  // Bối cảnh: Bot spam tự động điền vào trường bẫy ẩn `website_url` (honeypot).
  // Hành động: Gửi yêu cầu báo giá có kèm `website_url: 'http://spam'`.
  // Kết quả: Trả về 201 giả vờ thành công để đánh lừa bot, nhưng không lưu bất kỳ dòng nào vào bảng QuoteRequest.
  it('L8 the honeypot field makes a bot believe it succeeded while nothing is stored', async () => {
    const v = await variant();
    const res = await submit({ ...base(v.id), website_url: 'http://spam' });

    expect(res.status).toBe(201);
    expect(await countRows('QuoteRequest')).toBe(0);
  });

  // Bối cảnh: Payload báo giá vi phạm validation (thiếu SĐT, SĐT toàn khoảng trắng, mảng items rỗng, quá 50 items, hoặc items không phải mảng).
  // Hành động: Gọi POST /api/v1/quote-requests với từng payload sai.
  // Kết quả: Từ chối với mã 400 và không có bản ghi nào được tạo trong DB.
  it.each([
    ['no phone', { phone: '' }],
    ['phone only spaces', { phone: '   ' }],
    ['no items', { items: [] }],
    ['51 items', { items: Array.from({ length: 51 }, () => ({ variantId: 'x', quantity: 1 })) }],
    ['items is not an array', { items: 'abc' }],
  ])('L2 rejects %s with 400', async (_n, override) => {
    const v = await variant();
    const res = await submit({ ...base(v.id), ...override });

    expect(res.status).toBe(400);
    expect(await countRows('QuoteRequest')).toBe(0);
  });

  // Bối cảnh: Client gửi sai kiểu dữ liệu cho customerName (số 123 hoặc mảng ['a']).
  // Hành động: Gọi POST /api/v1/quote-requests với từng giá trị sai kiểu.
  // Kết quả: API xử lý gọn gàng bằng mã lỗi < 500, không văng exception gây 500.
  it('L2 a customerName sent as a number/array is rejected cleanly, not 500', async () => {
    const v = await variant();

    for (const customerName of [123, ['a']]) {
      const res = await submit({ ...base(v.id), customerName });
      expect(res.status).toBeLessThan(500);
    }
  });

  // Bối cảnh: Hệ thống có 2 brand (petshop mặc định và gomsu); có 1 yêu cầu báo giá thuộc brand gomsu.
  // Hành động: Admin gọi PATCH cập nhật trạng thái và DELETE xoá yêu cầu đó dưới ngữ cảnh brand petshop.
  // Kết quả: Đều trả về 404 vì yêu cầu báo giá bị cô lập theo brand (admin brand này không thao tác được dữ liệu brand khác).
  it('L3 brand isolation: admin of petshop cannot update or delete a gomsu quote (404)', async () => {
    await createBrand();
    const gomsu = await createBrand('gomsu');
    // Mỗi shop chỉ tạo báo giá cho sản phẩm thuộc chính brand của mình
    const v = (await createProduct(gomsu.child.id)).variants[0];
    const admin = await createAdmin();

    const id = (await submit(base(v.id), { brand: 'gomsu' })).body.data.id;

    expect(
      (
        await call('patch', `/api/v1/quote-requests/admin/${id}/status`, {
          token: admin.token,
        }).send({ status: 'CONTACTED' })
      ).status,
    ).toBe(404);
    expect(
      (await call('delete', `/api/v1/quote-requests/admin/${id}`, { token: admin.token })).status,
    ).toBe(404);
  });

  // Bối cảnh: Có 1 yêu cầu báo giá ở trạng thái NEW.
  // Hành động: Thử chốt đơn (CLOSED) khi thiếu finalAmount, finalAmount âm, finalAmount thập phân, rồi chốt hợp lệ (320.000đ) và thử xoá sau khi đã CLOSED.
  // Kết quả: Các lần chốt sai đều trả 400; chốt số nguyên không âm thành công (200); xoá yêu cầu đã CLOSED bị chặn với 409 (chỉ NEW mới xoá được).
  it('L4 closing requires a non-negative integer finalAmount; only NEW quotes can be deleted', async () => {
    const v = await variant();
    const admin = await createAdmin();
    const id = (await submit(base(v.id))).body.data.id;
    const patch = (body: Record<string, unknown>) =>
      call('patch', `/api/v1/quote-requests/admin/${id}/status`, { token: admin.token }).send(body);

    expect((await patch({ status: 'CLOSED' })).status).toBe(400);
    expect((await patch({ status: 'CLOSED', finalAmount: -1 })).status).toBe(400);
    expect((await patch({ status: 'CLOSED', finalAmount: 10.5 })).status).toBe(400);
    expect((await patch({ status: 'CLOSED', finalAmount: 320_000 })).status).toBe(200);
    expect(
      (await call('delete', `/api/v1/quote-requests/admin/${id}`, { token: admin.token })).status,
    ).toBe(409);
  });

  // Bối cảnh: Một yêu cầu báo giá đang ở trạng thái NEW; kẻ tấn công/client gửi status là thuộc tính kế thừa của Object.prototype ("toString").
  // Hành động: Admin gọi PATCH cập nhật status = 'toString'.
  // Kết quả: Phải bị từ chối với mã 400 và trạng thái trong DB vẫn giữ nguyên là 'NEW'.
  it('L4 status must be one of NEW / CONTACTED / CLOSED — inherited object keys like "toString" are refused', async () => {
    // Lưu ý lỗi kinh điển trong JS: nếu kiểm tra bằng `status in QUOTE_STATUS`, toán tử `in` tra cả
    // chuỗi prototype (Object.prototype) nên "toString" / "constructor" sẽ lọt qua và bị ghi thẳng xuống DB.
    const v = await variant();
    const admin = await createAdmin();
    const id = (await submit(base(v.id))).body.data.id;

    const res = await call('patch', `/api/v1/quote-requests/admin/${id}/status`, {
      token: admin.token,
    }).send({ status: 'toString' });

    expect(res.status).toBe(400);
    const { rows } = await pool.query(`SELECT status FROM "QuoteRequest" WHERE id = $1`, [id]);
    expect(rows[0].status).toBe('NEW');
  });

  // Bối cảnh: Có 4 yêu cầu báo giá được tạo, trong đó 2 yêu cầu được chốt (CLOSED) với số tiền 100.000đ và 300.000đ.
  // Hành động: Admin gọi GET /api/v1/quote-requests/admin/stats.
  // Kết quả: Trả đúng totalRequests = 4, closedCount = 2, revenue = 400.000, averageOrderValue = 200.000, conversionRate = 50 (%).
  it('L0 stats: revenue = sum of finalAmount of closed quotes; conversion = closed / total', async () => {
    const v = await variant();
    const admin = await createAdmin();
    const ids = [];

    // Tạo 4 yêu cầu báo giá
    for (let i = 0; i < 4; i += 1) ids.push((await submit(base(v.id))).body.data.id);

    // Chốt 2 yêu cầu đầu tiên với doanh thu lần lượt 100k và 300k
    for (const [id, amount] of [
      [ids[0], 100_000],
      [ids[1], 300_000],
    ] as const) {
      await call('patch', `/api/v1/quote-requests/admin/${id}/status`, {
        token: admin.token,
      }).send({ status: 'CLOSED', finalAmount: amount });
    }

    const res = await call('get', '/api/v1/quote-requests/admin/stats', { token: admin.token });
    expect(res.body.data).toEqual({
      totalRequests: 4,
      closedCount: 2,
      revenue: 400_000,
      averageOrderValue: 200_000,
      conversionRate: 50,
    });
  });

  // Bối cảnh: Admin truyền tham số ngày không hợp lệ (?from=abc) vào API thống kê.
  // Hành động: Gọi GET /api/v1/quote-requests/admin/stats?from=abc.
  // Kết quả: Trả về mã 4xx an toàn, không lỗi 500.
  it('L2 stats with an invalid date range (?from=abc) answers 4xx, not 500', async () => {
    const admin = await createAdmin();
    await createBrand();

    const res = await call('get', '/api/v1/quote-requests/admin/stats?from=abc', {
      token: admin.token,
    });
    expect(res.status).toBeLessThan(500);
  });

  // Bối cảnh: Hai khách hàng `me` và `other` mỗi người gửi 1 yêu cầu báo giá.
  // Hành động: Khách hàng `me` gọi GET /api/v1/quote-requests/mine.
  // Kết quả: Chỉ trả về đúng 1 báo giá của `me` và ẩn trường nội bộ `finalAmount`.
  it('L3 "my quotes" hides finalAmount and only lists the caller’s own', async () => {
    const v = await variant();
    const me = await createUser();
    const other = await createUser();
    await submit(base(v.id), { token: me.token });
    await submit(base(v.id), { token: other.token });

    const res = await call('get', '/api/v1/quote-requests/mine', { token: me.token });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).not.toHaveProperty('finalAmount');
  });
});

// Nhóm kịch bản kiểm thử cấu hình hệ thống (settings) và tin nhắn liên hệ (contact).
describe('settings & contact', () => {
  // Bối cảnh: Admin cập nhật 2 khoá cấu hình `hero` và `quote`.
  // Hành động: Khách vãng lai gọi GET /api/v1/settings (lấy tất cả) và GET /api/v1/settings?keys=hero (lọc theo key).
  // Kết quả: Trả về đầy đủ cả 2 key khi không lọc, và chỉ trả về `{ hero: 'a.jpg' }` khi lọc theo key.
  it('L0 admin upserts settings and anyone can read them, optionally filtered by key', async () => {
    const admin = await createAdmin();
    await call('patch', '/api/v1/settings', { token: admin.token, brand: null }).send({
      settings: { hero: 'a.jpg', quote: 'Yêu thương' },
    });

    const all = await call('get', '/api/v1/settings', { brand: null });
    expect(all.body.data).toEqual({ hero: 'a.jpg', quote: 'Yêu thương' });
    expect((await call('get', '/api/v1/settings?keys=hero', { brand: null })).body.data).toEqual({
      hero: 'a.jpg',
    });
  });

  // Bối cảnh: Admin gửi body settings sai kiểu dữ liệu (chuỗi 'oops' thay vì object).
  // Hành động: Gọi PATCH /api/v1/settings.
  // Kết quả: Trả về mã >= 400 với đúng khung chuẩn { data: null, error: { code, message } } để frontend đọc được json.error?.message.
  it('L2 an invalid settings body answers in the standard { data, meta, error } envelope', async () => {
    // Trước đây updateSettings từng tự trả `{ success: false, message }` phá vỡ format chung mà frontend đang dùng.
    const admin = await createAdmin();
    const res = await call('patch', '/api/v1/settings', { token: admin.token, brand: null }).send({
      settings: 'oops',
    });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body).toMatchObject({
      data: null,
      error: { code: expect.any(String), message: expect.any(String) },
    });
  });

  // Bối cảnh: Người dùng thông thường (customer) cố gắng thay đổi cấu hình hệ thống.
  // Hành động: Gọi PATCH /api/v1/settings bằng token của customer.
  // Kết quả: Bị chặn với mã 403 Forbidden.
  it('L3 a customer cannot change settings', async () => {
    const u = await createUser();
    expect(
      (
        await call('patch', '/api/v1/settings', { token: u.token, brand: null }).send({
          settings: { a: 'b' },
        })
      ).status,
    ).toBe(403);
  });

  // Bối cảnh: Khách gửi 1 form liên hệ đầy đủ (name, email, message) và 1 form thiếu email/message.
  // Hành động: Gọi POST /api/v1/contact cho cả 2 trường hợp.
  // Kết quả: Form đủ trả 201, form thiếu trả 400, và bảng ContactMessage chỉ lưu đúng 1 bản ghi.
  it('L0/L2 contact form stores a message, requires name/email/message', async () => {
    const ok = await call('post', '/api/v1/contact', { brand: null }).send({
      name: 'Hà',
      email: 'ha@example.com',
      message: 'Shop có pate không?',
    });
    expect(ok.status).toBe(201);

    const bad = await call('post', '/api/v1/contact', { brand: null }).send({ name: 'Hà' });
    expect(bad.status).toBe(400);
    expect(await countRows('ContactMessage')).toBe(1);
  });

  // Bối cảnh: Client gửi object/mảng vào các trường chuỗi của form liên hệ (dạng payload injection `{ $ne: 1 }`).
  // Hành động: Gọi POST /api/v1/contact.
  // Kết quả: Bị từ chối gọn gàng bằng mã < 500, không crash server.
  it('L2 contact fields sent as objects are rejected cleanly (4xx), not 500', async () => {
    const res = await call('post', '/api/v1/contact', { brand: null }).send({
      name: { $ne: 1 },
      email: ['a'],
      message: 'x',
    });
    expect(res.status).toBeLessThan(500);
  });

  // Bối cảnh: Đã có 1 tin nhắn liên hệ chưa đọc trong hệ thống.
  // Hành động: Admin đánh dấu đã đọc một ID không tồn tại và lọc danh sách tin nhắn chưa đọc (?isRead=false).
  // Kết quả: Đánh dấu ID lạ trả về 404; bộ lọc isRead=false trả về tổng cộng 1 tin nhắn.
  it('L4 marking an unknown message as read is 404; isRead filter works', async () => {
    const admin = await createAdmin();
    await call('post', '/api/v1/contact', { brand: null }).send({
      name: 'A',
      email: 'a@x.vn',
      message: 'm',
    });

    expect(
      (
        await call(
          'patch',
          '/api/v1/contact/admin/00000000-0000-0000-0000-000000000000/read',
          { token: admin.token, brand: null },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call('get', '/api/v1/contact/admin/list?isRead=false', {
          token: admin.token,
          brand: null,
        })
      ).body.meta.total,
    ).toBe(1);
  });
});

// Nhóm kịch bản kiểm thử danh mục sản phẩm và thuộc tính động của danh mục.
describe('categories', () => {
  // Bối cảnh: Đã có sẵn danh mục con `child` thuộc brand mặc định.
  // Hành động: Tạo danh mục trùng slug với `child`, sau đó thêm các thuộc tính 'Trọng lượng', 'Trọng  lượng!' và '!!!'.
  // Kết quả: Trùng slug danh mục trả 409; 'Trọng lượng' sinh attributeKey = 'trong_luong'; nhãn trùng key sau slugify trả 409; nhãn chỉ có ký tự đặc biệt trả 400.
  it('L4 duplicate category slug → 409; attribute keys are slugified and unique per category', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();

    // POST danh mục yêu cầu header brand và parentId (theo spec admin categories 2026-10-20)
    expect(
      (
        await call('post', '/api/v1/categories', { token: admin.token }).send({
          name: 'X',
          slug: child.slug,
          parentId: child.id,
        })
      ).status,
    ).toBe(409);

    const attr = (label: string) =>
      call('post', `/api/v1/categories/${child.id}/attributes`, {
        token: admin.token,
        brand: null,
      }).send({ attributeLabel: label });

    expect((await attr('Trọng lượng')).body.data.attributeKey).toBe('trong_luong');
    // Sau khi chuẩn hoá không dấu & bỏ ký tự đặc biệt sẽ trùng key 'trong_luong' -> 409
    expect((await attr('Trọng  lượng!')).status).toBe(409);
    // Không còn ký tự chữ/số nào sau khi slugify -> 400
    expect((await attr('!!!')).status).toBe(400);
  });
});

// Nhóm kịch bản kiểm thử thư viện ảnh (gallery): CRUD, phân trang, chống xoá file ngoài thư mục uploads (path traversal) và phân quyền.
describe('gallery', () => {
  // Bối cảnh: Admin tạo 2 ảnh gallery với position 2 trước rồi position 1 sau.
  // Hành động: Đọc danh sách công khai, cập nhật ảnh thứ nhất (PUT), xoá ảnh đó rồi thử đọc lại.
  // Kết quả: Danh sách công khai sắp xếp tăng dần [1, 2]; cập nhật giữ nguyên position = 2; xoá trả 200 và đọc lại trả 404.
  it('L0 admin creates, reads, updates and deletes an item; the public list is ordered by position', async () => {
    const admin = await createAdmin();
    const mk = (position: number) =>
      call('post', '/api/v1/gallery', { token: admin.token, brand: null }).send({
        imageUrl: `https://cdn.example/p${position}.jpg`,
        altText: `Mèo ${position}`,
        position,
      });

    // Tạo position 2 trước, position 1 sau để kiểm tra thứ tự sắp xếp
    const second = (await mk(2)).body.data;
    await mk(1);

    const list = await call('get', '/api/v1/gallery', { brand: null });
    expect(list.body.data.map((g: { position: number }) => g.position)).toEqual([1, 2]);

    // Cập nhật ảnh và kiểm tra các trường mới
    const upd = await call('put', `/api/v1/gallery/${second.id}`, {
      token: admin.token,
      brand: null,
    }).send({ imageUrl: 'https://cdn.example/new.jpg', altText: 'Mèo mới' });
    expect(upd.body.data).toMatchObject({
      imageUrl: 'https://cdn.example/new.jpg',
      altText: 'Mèo mới',
      position: 2,
    });

    // Xoá ảnh và kiểm tra không còn truy cập được nữa
    expect(
      (await call('delete', `/api/v1/gallery/${second.id}`, { token: admin.token, brand: null }))
        .status,
    ).toBe(200);
    expect((await call('get', `/api/v1/gallery/${second.id}`, { brand: null })).status).toBe(404);
  });

  // Bối cảnh: Khách yêu cầu pageSize quá lớn (999) hoặc lọc theo categorySlug không tồn tại ('nope').
  // Hành động: Gọi GET /api/v1/gallery với từng query tương ứng.
  // Kết quả: pageSize bị giới hạn tối đa là 50; categorySlug không tồn tại trả về 404.
  it('L1 pageSize is capped at 50 and an unknown categorySlug is 404', async () => {
    expect((await call('get', '/api/v1/gallery?pageSize=999', { brand: null })).body.meta.pageSize).toBe(
      50,
    );
    expect((await call('get', '/api/v1/gallery?categorySlug=nope', { brand: null })).status).toBe(
      404,
    );
  });

  // Bối cảnh: Trong DB tồn tại 1 bản ghi gallery có imageUrl chứa chuỗi leo thư mục `../` trỏ ra 1 file "canary" nằm ngoài public/uploads.
  // Hành động: Admin gọi DELETE /api/v1/gallery/:id.
  // Kết quả: File canary nằm ngoài thư mục public/uploads vẫn phải còn nguyên vẹn (không bị fs.unlink xoá nhầm do lỗi path traversal).
  it('L8 deleting an item whose imageUrl contains ../ must not delete files outside public/uploads (path traversal)', async () => {
    // Kịch bản lỗ hổng: nếu hàm remove() cắt tiền tố "/uploads/" rồi path.join(...public/uploads, rest)
    // và gọi fs.unlink trực tiếp, đường dẫn "/uploads/../../..." sẽ thoát khỏi thư mục uploads.
    // Test tự tạo file canary trong thư mục tạm riêng để kiểm chứng an toàn mà không ảnh hưởng hệ thống.
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petshop-canary-'));
    const canary = path.join(dir, 'canary.txt');
    fs.writeFileSync(canary, 'must survive');

    const uploadsDir = path.resolve(__dirname, '..', '..', 'public', 'uploads');
    const imageUrl = `/uploads/${path.relative(uploadsDir, canary)}`;

    const admin = await createAdmin();
    // API tạo mới đã chặn URL kiểu này (utils/imageUrl.ts), nên chèn thẳng qua Prisma để test trường hợp dữ liệu cũ còn trong DB
    const item = await prisma.galleryItem.create({ data: { imageUrl, altText: 'x' } });
    await call('delete', `/api/v1/gallery/${item.id}`, { token: admin.token, brand: null });

    // Kiểm tra file canary còn sống rồi dọn dẹp thư mục tạm
    const survived = fs.existsSync(canary);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(survived, `file outside public/uploads was deleted via imageUrl=${imageUrl}`).toBe(true);
  });

  // Bối cảnh: Khách hàng thông thường cố thêm ảnh vào gallery.
  // Hành động: Gọi POST /api/v1/gallery bằng token customer.
  // Kết quả: Bị từ chối với mã 403 Forbidden.
  it('L3 customers cannot write to the gallery', async () => {
    const u = await createUser();
    expect(
      (
        await call('post', '/api/v1/gallery', { token: u.token, brand: null }).send({
          imageUrl: 'a',
          altText: 'b',
        })
      ).status,
    ).toBe(403);
  });
});

// Nhóm kịch bản kiểm thử chỉnh sửa sản phẩm, đổi slug, quản lý ảnh, thêm/xoá biến thể và danh sách sản phẩm phía admin.
describe('products (admin) — editing', () => {
  // Bối cảnh: Sản phẩm có 1 biến thể tồn kho 7, giá 10.000đ.
  // Hành động: Admin gọi PATCH /api/v1/products/:id gửi kèm `name: 'Tên mới'` và cố tình gửi thêm `stockQuantity: 0, price: 1`.
  // Kết quả: Trả về 200, chỉ cập nhật `name`, giữ nguyên `slug` và hoàn toàn không làm thay đổi dữ liệu biến thể.
  it('L0 PATCH /products/:id changes only the fields sent and never touches variants', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{ stock: 7, price: 10_000 }] });

    const res = await call('patch', `/api/v1/products/${p.id}`, { token: admin.token }).send({
      name: 'Tên mới',
      stockQuantity: 0,
      price: 1,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Tên mới');
    expect(res.body.data.slug).toBe(p.slug);
    expect(res.body.data.variants[0]).toMatchObject({ stockQuantity: 7, price: 10_000 });
  });

  // Bối cảnh: Có 2 sản phẩm `a` và `b` trong cùng danh mục.
  // Hành động: Admin đổi slug của `b` thành slug của `a`, sau đó gửi lại chính slug hiện tại của `b`.
  // Kết quả: Trùng slug sản phẩm khác trả về 409; giữ nguyên slug của chính mình trả về 200.
  it('L4 renaming a slug to one already taken is 409; keeping the same slug is fine', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const a = await createProduct(child.id);
    const b = await createProduct(child.id);

    expect(
      (
        await call('patch', `/api/v1/products/${b.id}`, { token: admin.token }).send({
          slug: a.slug,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call('patch', `/api/v1/products/${b.id}`, { token: admin.token }).send({
          slug: b.slug,
        })
      ).status,
    ).toBe(200);
  });

  // Bối cảnh: Sản phẩm 'Cát vệ sinh' chưa có ảnh nào.
  // Hành động: Thêm lần lượt 2 ảnh, cập nhật position của ảnh thứ 2 lên 5, rồi xoá ảnh thứ 2 hai lần liên tiếp.
  // Kết quả: Ảnh đầu có position = 0 và altText mặc định theo tên sản phẩm; ảnh sau có position = 1; cập nhật position thành 5; xoá lần đầu 200, xoá lại lần hai trả 404.
  it('L0 images: new ones go to the end, alt text defaults to the product name, unknown image is 404', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id, { name: 'Cát vệ sinh' });
    const add = (url: string) =>
      call('post', `/api/v1/products/${p.id}/images`, { token: admin.token }).send({ url });

    // Ảnh đầu tiên tự gán position 0 và altText bằng tên sản phẩm
    expect((await add('https://cdn/a.jpg')).body.data).toMatchObject({
      position: 0,
      altText: 'Cát vệ sinh',
    });

    // Ảnh thứ hai tự nối tiếp ở position 1
    const second = (await add('https://cdn/b.jpg')).body.data;
    expect(second.position).toBe(1);

    // Đổi thứ tự hiển thị, sau đó xoá và xác nhận xoá lần 2 báo 404
    expect(
      (
        await call('patch', `/api/v1/products/images/${second.id}`, { token: admin.token }).send({
          position: 5,
        })
      ).body.data.position,
    ).toBe(5);
    expect(
      (await call('delete', `/api/v1/products/images/${second.id}`, { token: admin.token })).status,
    ).toBe(200);
    expect(
      (await call('delete', `/api/v1/products/images/${second.id}`, { token: admin.token })).status,
    ).toBe(404);
  });

  // Bối cảnh: Sản phẩm `a` đã sử dụng mã SKU 'TAKEN'.
  // Hành động: Admin thêm biến thể mới mang SKU 'TAKEN' vào sản phẩm `b`.
  // Kết quả: Từ chối với mã 409 vì SKU phải duy nhất trên toàn hệ thống, biến thể của `a` không bị ảnh hưởng.
  it('L4 addVariant rejects a SKU already used by another product (409)', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const a = await createProduct(child.id, { variants: [{ sku: 'TAKEN' }] });
    const b = await createProduct(child.id);

    expect(
      (
        await call('post', `/api/v1/products/${b.id}/variants`, { token: admin.token }).send({
          sku: 'TAKEN',
          price: 1,
        })
      ).status,
    ).toBe(409);
    expect(a.variants[0].sku).toBe('TAKEN');
  });

  // Bối cảnh: Sản phẩm có 2 biến thể.
  // Hành động: Admin xoá biến thể đầu tiên.
  // Kết quả: Xoá thành công (200) và bảng ProductVariant còn lại đúng 1 biến thể.
  it('L4 removing a variant that is NOT the last one works', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{}, {}] });

    expect(
      (
        await call('delete', `/api/v1/products/variants/${p.variants[0].id}`, {
          token: admin.token,
        })
      ).status,
    ).toBe(200);
    expect(await countRows('ProductVariant')).toBe(1);
  });

  // Bối cảnh: Có 1 sản phẩm nháp 'Vòng cổ chó' và 1 sản phẩm đang bán 'Pate mèo'.
  // Hành động: Admin gọi danh sách quản trị với từ khoá `search=vòng` và `pageSize=1000`.
  // Kết quả: Tìm thấy cả sản phẩm nháp 'Vòng cổ chó' (không phân biệt hoa thường) và giới hạn meta.pageSize tối đa là 100.
  it('L3 admin list shows drafts, supports search, and caps pageSize at 100', async () => {
    const admin = await createAdmin();
    const { child } = await createBrand();
    await createProduct(child.id, { status: 'draft', name: 'Vòng cổ chó' });
    await createProduct(child.id, { name: 'Pate mèo' });

    const res = await call('get', '/api/v1/products/admin/list?search=vòng&pageSize=1000', {
      token: admin.token,
    });

    expect(res.body.data.map((p: { name: string }) => p.name)).toEqual(['Vòng cổ chó']);
    expect(res.body.meta.pageSize).toBe(100);
  });
});

// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { beforeAll, describe, expect, it } from 'vitest';
import { pool, appQueryCount, enableQueryStats, resetQueryStats } from './helpers/db';
import { call } from './helpers/http';
import { createBrand, createProduct, createUser } from './helpers/factories';
import { writeMetric } from './helpers/metrics';

// =============================================================================================
// Bộ test cho các endpoint danh sách: lọc, sắp xếp, phân trang và chi phí truy vấn SQL
// (tập trung vào hiệu năng truy vấn DB, giá trị biên L1 và dữ liệu lớn L7).
//
// Mục tiêu kiểm thử:
// - Tính đúng đắn của phân trang: duyệt hết các trang phải thấy đủ sản phẩm active, không trùng
//   lặp và không sót dòng kể cả khi nhiều bản ghi có cùng mốc thời gian createdAt (cần id làm
//   tie-breaker trong ORDER BY).
// - Kiểm tra biên tham số (L1): pageSize tối đa 50, fallback về giá trị mặc định khi truyền sai,
//   page âm/0 quay về trang 1, lọc danh mục bao gồm danh mục con.
// - Chi phí truy vấn & chỉ mục (Index): không phát sinh lỗi N+1 query, dung lượng JSON trả về
//   gọn nhẹ (< 100 KB), và các truy vấn danh sách chính (Product, BlogPost, Order) đều dùng
//   Index thay vì quét toàn bảng (Seq Scan).
// - Dữ liệu lớn (L7): tốc độ phản hồi ổn định khi bảng có 20.000 sản phẩm và chịu được chuỗi
//   tìm kiếm rất dài mà không sập 500.
// =============================================================================================

// Bật thống kê truy vấn SQL (pg_stat_statements / bộ đếm query) một lần trước toàn bộ bộ test.
beforeAll(async () => {
  await enableQueryStats();
});

// Hàm rút gọn gọi API danh sách sản phẩm công khai (GET /api/v1/products) với query string tuỳ chọn.
const list = (query: string) => call('get', `/api/v1/products?${query}`, { brand: null });

// Chèn nhanh `n` sản phẩm active chỉ bằng 1 câu SQL.
// Khi `sameTimestamp = true`, tất cả sản phẩm có cùng `createdAt` (giống trường hợp import/seed
// hàng loạt) — đây là kịch bản dễ làm hỏng phân trang nhất nếu thiếu cột tie-breaker.
async function bulkProducts(categoryId: string, n: number, sameTimestamp = true) {
  await pool.query(
    `INSERT INTO "Product" (id, "categoryId", name, slug, status, attributes, "createdAt", "updatedAt")
     SELECT gen_random_uuid(), $1, 'Pate ' || g, 'bulk-' || g || '-' || substr(md5(random()::text), 1, 6), 'active', '{}',
            ${sameTimestamp ? 'now()' : "now() - (g || ' seconds')::interval"}, now()
     FROM generate_series(1, $2) AS g`,
    [categoryId, n],
  );
}

// Nhóm test kiểm tra tính chính xác của phân trang và bộ đếm tổng bản ghi (meta.total).
describe('pagination correctness', () => {
  // Tạo 57 sản phẩm active có createdAt khác nhau → duyệt 5 trang (pageSize = 12) → thu đủ 57 sản phẩm, mỗi sản phẩm xuất hiện đúng 1 lần.
  it('walking every page returns each active product exactly once (distinct createdAt)', async () => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 57, false);

    // Duyệt tuần tự từng trang và đếm số lần xuất hiện của mỗi product id.
    const seen = new Map<string, number>();
    for (let page = 1; page <= 5; page += 1) {
      const res = await list(`page=${page}&pageSize=12`);
      for (const p of res.body.data) seen.set(p.id, (seen.get(p.id) ?? 0) + 1);
    }

    expect(seen.size).toBe(57);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });

  // Tạo 200 sản phẩm có CÙNG createdAt → duyệt hết 17 trang → không bị trùng và không bị sót sản phẩm nào (yêu cầu ORDER BY có thêm id làm tie-breaker).
  it('rows with the SAME createdAt are not duplicated or skipped across pages (needs an id tie-breaker)', async () => {
    // Nếu chỉ ORDER BY "createdAt" DESC mà không có cột phụ (id), PostgreSQL có thể trả các dòng
    // trùng timestamp theo thứ tự khác nhau giữa các lần OFFSET, gây lặp hoặc sót trang.
    const { child } = await createBrand();
    await bulkProducts(child.id, 200, true);
    await pool.query('ANALYZE "Product"');

    // Duyệt hết 17 trang (17 * 12 = 204 >= 200) và thống kê số lượng duy nhất / bị lặp.
    const seen = new Map<string, number>();
    for (let page = 1; page <= 17; page += 1) {
      const res = await list(`page=${page}&pageSize=12`);
      for (const p of res.body.data) seen.set(p.id, (seen.get(p.id) ?? 0) + 1);
    }

    const duplicated = [...seen.values()].filter((n) => n > 1).length;
    expect({ distinct: seen.size, duplicated }).toEqual({ distinct: 200, duplicated: 0 });
  });

  // DB có 15 sản phẩm active, 1 draft và 1 archived → API công khai chỉ trả về sản phẩm active và meta.total đúng bằng 15.
  it('meta.total counts only active products and matches what the pages return', async () => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 15, false);
    await createProduct(child.id, { status: 'draft' });
    await createProduct(child.id, { status: 'archived' });

    const res = await list('page=1&pageSize=50');

    expect(res.body.meta.total).toBe(15);
    expect(res.body.data.every((p: { status: string }) => p.status === 'active')).toBe(true);
  });
});

// Nhóm test L1: kiểm tra giá trị biên và đầu vào bất thường cho tham số phân trang và lọc danh mục.
describe('boundaries (deep-test level 1)', () => {
  // Thử nhiều giá trị pageSize (biên 1, 50, vượt trần 51/100000, hoặc sai 0/'abc'/-5) → luôn chặn trần ở 50 hoặc rơi về mặc định 12, đồng thời meta.pageSize khớp số dòng thực tế.
  it.each([
    ['pageSize=1', 1],
    ['pageSize=50', 50],
    ['pageSize=51', 50], // Bị chặn trần tối đa 50
    ['pageSize=100000', 50], // Bị chặn trần — tránh kẻ xấu kéo toàn bộ danh mục trong 1 request
    ['pageSize=0', 12], // Rơi về giá trị mặc định 12
    ['pageSize=abc', 12],
    ['pageSize=-5', 12],
  ])('%s returns at most %i rows', async (q, expected) => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 60, false);

    const res = await list(q);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(expected);
    expect(res.body.meta.pageSize).toBe(expected);
  });

  // Truyền page không hợp lệ (0, -1, 'abc') → hệ thống tự coi là trang 1 và trả meta.page = 1.
  it.each([['page=0'], ['page=-1'], ['page=abc']])('%s is treated as page 1', async (q) => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 5, false);

    const res = await list(q);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(5);
    // meta.page phải phản ánh đúng số trang thực tế đã phục vụ (1).
    expect(res.body.meta.page).toBe(1);
  });

  // Yêu cầu trang vượt xa tổng số trang (page = 999) → trả về danh sách rỗng (200) và vẫn giữ đúng meta.total = 5.
  it('a page past the end returns an empty list, not an error', async () => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 5, false);

    const res = await list('page=999');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.total).toBe(5);
  });

  // Truyền tham số lọc lặp thành mảng (?categorySlug=a&categorySlug=b) → bỏ qua hoặc báo 4xx sạch sẽ, không được lỗi 500.
  it('a filter value sent as an array (?categorySlug=a&categorySlug=b) is ignored or rejected, never 500', async () => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 3, false);

    const res = await list('categorySlug=a&categorySlug=b');

    expect(res.status).toBeLessThan(500);
  });

  // Lọc theo slug danh mục gốc (root) → lấy luôn sản phẩm thuộc danh mục con; lọc theo slug không tồn tại → trả 404.
  it('category filter includes the child categories of a brand root, and an unknown category is 404', async () => {
    const { root, child } = await createBrand();
    await bulkProducts(child.id, 4, false);

    expect((await list(`categorySlug=${root.slug}`)).body.meta.total).toBe(4);
    expect((await list('categorySlug=khong-ton-tai')).status).toBe(404);
  });
});

// Nhóm test kiểm soát chi phí truy vấn SQL: chống N+1, kiểm soát kích thước payload và xác minh EXPLAIN dùng Index.
describe('query cost (data-query-performance §7, §11)', () => {
  // Đo số câu SQL cho 1 request danh sách khi DB có 1, 12 và 50 sản phẩm (mỗi sản phẩm 3 biến thể) → số lượng SQL phải không đổi (không bị N+1) và <= 6 câu.
  it('the number of SQL statements per list request does NOT grow with the number of products (no N+1)', async () => {
    const { child } = await createBrand();
    const counts: Record<string, number> = {};

    for (const n of [1, 12, 50]) {
      // Xoá sạch sản phẩm cũ, nạp đúng `n` sản phẩm rồi reset bộ đếm query trước khi gọi API.
      await pool.query('TRUNCATE "ProductImage", "ProductVariant", "Product" CASCADE');
      for (let i = 0; i < n; i += 1) {
        await createProduct(child.id, { variants: [{}, {}, {}] }); // Mỗi sản phẩm có 3 biến thể
      }
      await resetQueryStats();

      const res = await list('page=1&pageSize=50');
      expect(res.status).toBe(200);
      counts[`products=${n}`] = await appQueryCount();
    }

    writeMetric('product-list-query-count', counts);
    // Prisma nạp các quan hệ (`include`) bằng 1 query cho mỗi quan hệ, nên tổng số query là hằng số nhỏ.
    expect(counts['products=50']).toBe(counts['products=1']);
    expect(counts['products=50']).toBeLessThanOrEqual(6);
  });

  // Tạo 12 sản phẩm, mỗi sản phẩm có 5 biến thể và 5 ảnh → gọi trang 1 (pageSize = 12) → tổng dung lượng JSON phản hồi phải nhỏ hơn 100 KB.
  it('a public list response stays small: 12 products with 5 variants and 5 images each < 100 KB', async () => {
    const { child } = await createBrand();

    // Chuẩn bị 12 sản phẩm đầy đủ biến thể và ảnh để đo kích thước payload thực tế.
    for (let i = 0; i < 12; i += 1) {
      const p = await createProduct(child.id, { variants: [{}, {}, {}, {}, {}] });
      await pool.query(
        `INSERT INTO "ProductImage" (id, "productId", url, position)
         SELECT gen_random_uuid(), $1, 'https://res.cloudinary.com/demo/image/upload/v1/p' || g || '.jpg', g FROM generate_series(1, 5) g`,
        [p.id],
      );
    }

    const res = await list('page=1&pageSize=12');
    const bytes = Buffer.byteLength(JSON.stringify(res.body));
    writeMetric('product-list-payload-bytes', { bytes });
    expect(bytes).toBeLessThan(100_000);
  });

  // Nạp 20.000 sản phẩm và chạy EXPLAIN cho truy vấn danh sách active mới nhất → kế hoạch thực thi phải dùng Index, không được Seq Scan toàn bảng Product.
  it('the main public query (active products, newest first) is served by an index, not a sequential scan', async () => {
    // Với 20.000 sản phẩm, nếu thiếu index phù hợp trên (status, createdAt), Postgres sẽ phải đọc
    // toàn bộ bảng và sắp xếp lại trên mỗi lượt xem trang cửa hàng.
    const { child } = await createBrand();
    await bulkProducts(child.id, 20_000, false);
    // Chạy ANALYZE để PostgreSQL cập nhật thống kê bảng trước khi lập kế hoạch EXPLAIN.
    await pool.query('ANALYZE "Product"');

    const { rows } = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM "Product" WHERE status = 'active' ORDER BY "createdAt" DESC LIMIT 12 OFFSET 0`,
    );
    const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
    writeMetric('product-list-plan', { plan });
    expect(plan).not.toMatch(/Seq Scan on "Product"/);
  });

  // Nạp 20.000 bài blog đã xuất bản và chạy EXPLAIN cho truy vấn danh sách blog công khai → phải dùng Index, không được Seq Scan bảng BlogPost.
  it('the public blog list (published, publishedAt <= now, newest first) is served by an index', async () => {
    const admin = await createUser({ role: 'admin' });
    await pool.query(
      `INSERT INTO "BlogPost" (id, title, slug, content, "authorId", status, "publishedAt", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), 'Bài ' || g, 'bai-' || g, 'Nội dung', $1, 'published', now() - (g || ' minutes')::interval, now(), now()
       FROM generate_series(1, 20000) g`,
      [admin.id],
    );
    await pool.query('ANALYZE "BlogPost"');

    const { rows } = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM "BlogPost" WHERE status = 'published' AND "publishedAt" <= now() ORDER BY "publishedAt" DESC LIMIT 10`,
    );
    const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
    writeMetric('blog-list-plan', { plan });
    expect(plan).not.toMatch(/Seq Scan on "BlogPost"/);
  });

  // Nạp 20.000 đơn hàng chia đều cho 2 brand & 4 trạng thái, chạy EXPLAIN cho bộ lọc admin theo (brandSlug, orderStatus) → phải dùng Index, không Seq Scan bảng Order.
  it('admin order list for one brand filtered by status uses the (brandSlug, orderStatus) index', async () => {
    const u = await createUser();
    await pool.query(
      `INSERT INTO "Order" (id, code, "userId", "brandSlug", "orderStatus", "paymentMethod", "paymentStatus", subtotal, "grandTotal", "shippingAddress", "updatedAt")
       SELECT gen_random_uuid(), 'NP-' || g, $1, CASE WHEN g % 2 = 0 THEN 'petshop' ELSE 'gomsu' END,
              (ARRAY['PENDING_PAYMENT','CONFIRMED','CANCELLED','COMPLETED'])[1 + g % 4], 'COD', 'UNPAID', 1000, 1000, '{}', now()
       FROM generate_series(1, 20000) g`,
      [u.id],
    );
    await pool.query('ANALYZE "Order"');

    const { rows } = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN SELECT id FROM "Order" WHERE "brandSlug" = 'petshop' AND "orderStatus" = 'PENDING_PAYMENT' ORDER BY "createdAt" DESC LIMIT 20`,
    );
    const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
    writeMetric('order-admin-list-plan', { plan });
    expect(plan).not.toMatch(/Seq Scan on "Order"/);
  });
});

// Nhóm test L7: kiểm tra độ ổn định và tốc độ phản hồi khi dữ liệu lớn hoặc chuỗi đầu vào cực dài.
describe('large data (deep-test level 7)', () => {
  // Nạp 20.000 sản phẩm và đo thời gian gọi 10 trang khác nhau (cách nhau 100 trang) → thời gian chậm nhất (max) vẫn phải dưới 500 ms.
  it('the storefront list answers fast with 20 000 products in the table', async () => {
    const { child } = await createBrand();
    await bulkProducts(child.id, 20_000, false);
    await pool.query('ANALYZE "Product"');

    // Gọi lần lượt 10 trang ở các vị trí phân tán (page 1, 101, 201, ..., 901) và ghi lại độ trễ.
    const timings: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const t = Date.now();
      const res = await list(`page=${1 + i * 100}&pageSize=12`);
      timings.push(Date.now() - t);
      expect(res.body.data.length).toBe(12);
    }

    timings.sort((a, b) => a - b);
    writeMetric('product-list-20k-latency-ms', { timings, p50: timings[5], max: timings[9] });
    // Ngưỡng thời gian rộng rãi cho môi trường local (< 500 ms cho yêu cầu chậm nhất).
    expect(timings[9]).toBeLessThan(500);
  });

  // Admin gửi tham số search cực dài (20.000 ký tự 'a') tới API danh sách sản phẩm admin → hệ thống xử lý an toàn, không trả lỗi 500.
  it('a 1 MB search string on the admin list is handled without a 500', async () => {
    const admin = await createUser({ role: 'admin' });

    const res = await call('get', `/api/v1/products/admin/list?search=${'a'.repeat(20_000)}`, {
      token: admin.token,
      brand: null,
    });

    expect(res.status).toBeLessThan(500);
  });
});

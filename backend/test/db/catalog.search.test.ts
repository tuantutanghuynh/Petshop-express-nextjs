// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import prisma from '../../services/prisma';
import { toSearchText } from '../../utils/searchText';
import { pool } from './helpers/db';
import { call } from './helpers/http';
import { BRAND, createAdmin, createBrand, createProduct } from './helpers/factories';
import { runConcurrently } from './helpers/concurrency';

/**
 * Bộ test kiểm tra tính năng tìm kiếm công khai (`q`) và sắp xếp (`sort`) của
 * `GET /api/v1/products`, cùng 2 cột dẫn xuất (derived columns) hỗ trợ chúng trong bảng `Product`:
 *   - `searchName`: tên sản phẩm viết thường, đã bỏ dấu tiếng Việt (giúp tìm "pate meo" vẫn ra "Pate mèo").
 *   - `minPrice`: giá thấp nhất trong các biến thể của sản phẩm, dùng làm khóa sắp xếp cho "price" / "-price".
 *
 * Bất biến (invariant) quan trọng cần luôn đúng sau mọi thao tác ghi:
 *   `Product.minPrice` = `MIN(ProductVariant.price)` thực tế của sản phẩm đó.
 */

// Truy vấn song song giá `minPrice` đang lưu trên bảng `Product` và giá nhỏ nhất thực tế từ `ProductVariant`
async function minPriceOf(productId: string) {
  const { rows } = await pool.query(
    `SELECT p."minPrice" AS stored, (SELECT MIN(v."price") FROM "ProductVariant" v WHERE v."productId" = p."id") AS actual
     FROM "Product" p WHERE p."id" = $1`,
    [productId],
  );
  return rows[0] as { stored: number | null; actual: number | null };
}

// Helper gọi API admin để tạo nhanh một sản phẩm kèm danh sách biến thể theo mảng giá truyền vào
async function adminCreate(
  token: string,
  categoryId: string,
  name: string,
  slug: string,
  prices: number[],
) {
  const res = await call('post', '/api/v1/products', { token }).send({
    categoryId,
    name,
    slug,
    status: 'active',
    variants: prices.map((price, i) => ({
      sku: `${slug}-${i}`,
      price,
      stockQuantity: 5,
    })),
  });
  expect(res.status).toBe(201);
  return res.body.data as { id: string; variants: { id: string; price: number }[] };
}

// Nhóm test kiểm tra câu SQL backfill cột `searchName` trong file migration
describe('search text backfill', () => {
  // Đầu vào: nhiều chuỗi mẫu có dấu tiếng Việt/tiếng Pháp, chữ hoa và khoảng trắng thừa
  // Hành động: trích xuất biểu thức SQL từ migration và chạy trực tiếp trên PostgreSQL
  // Kết quả mong đợi: đầu ra SQL khớp hoàn toàn với hàm `toSearchText` phía TypeScript
  it('the SQL in the migration gives exactly what toSearchText gives', async () => {
    // Tìm file migration thêm cột searchName và trích biểu thức SQL dùng để cập nhật
    const dir = path.join(__dirname, '../../prisma/migrations');
    const file = readdirSync(dir).find((d) => d.endsWith('_add_product_search_and_min_price'));
    const sql = readFileSync(path.join(dir, file!, 'migration.sql'), 'utf8');
    const expr = /SET "searchName" = ([\s\S]*?\));\n/.exec(sql)![1].replaceAll('"name"', 'x');

    const samples = [
      'Pate mèo vị cá ngừ',
      '  ĐỆM NGỦ  êm ',
      'Sữa tắm Ưu đãi',
      'Hạt cho chó trưởng thành',
      'Xương gặm Ỷ Ỹ',
      'Crème brûlée',
    ];

    // So sánh từng chuỗi mẫu giữa kết quả PostgreSQL và hàm `toSearchText`
    for (const s of samples) {
      const { rows } = await pool.query(
        `SELECT ${expr} AS out FROM (VALUES ($1::text)) t(x)`,
        [s],
      );
      expect(rows[0].out, s).toBe(toSearchText(s));
    }
  });
});

// Nhóm test kiểm tra 2 cột dẫn xuất (`searchName`, `minPrice`) trên mọi luồng ghi dữ liệu
describe('derived columns on every write path', () => {
  // Đầu vào: admin tạo sản phẩm tên có dấu với 2 biến thể giá 28000 và 18000
  // Hành động: gọi API tạo sản phẩm rồi đọc trực tiếp bản ghi trong DB
  // Kết quả mong đợi: `searchName` là 'pate meo vi ca' và `minPrice` là 18000
  it('create fills searchName and minPrice', async () => {
    const { child } = await createBrand();
    const admin = await createAdmin();
    const p = await adminCreate(
      admin.token,
      child.id,
      'Pate Mèo Vị Cá',
      'pate-meo-vi-ca',
      [28000, 18000],
    );
    const row = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.searchName).toBe('pate meo vi ca');
    expect(row.minPrice).toBe(18000);
  });

  // Đầu vào: sản phẩm đã tạo với tên 'Pate mèo'
  // Hành động: gọi API PATCH đổi tên sản phẩm thành 'Hạt chó'
  // Kết quả mong đợi: API trả 200 và `searchName` trong DB được cập nhật thành 'hat cho'
  it('renaming updates searchName', async () => {
    const { child } = await createBrand();
    const admin = await createAdmin();
    const p = await adminCreate(admin.token, child.id, 'Pate mèo', 'pate-a', [10000]);

    expect(
      (
        await call('patch', `/api/v1/products/${p.id}`, { token: admin.token }).send({
          name: 'Hạt chó',
        })
      ).status,
    ).toBe(200);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).searchName,
    ).toBe('hat cho');
  });

  // Đầu vào: sản phẩm có 2 biến thể giá 50000 và 30000
  // Hành động: lần lượt tăng giá biến thể rẻ nhất -> thêm biến thể rẻ hơn -> xóa biến thể mới thêm
  // Kết quả mong đợi: sau mỗi thao tác, `minPrice` lưu trong DB luôn khớp giá nhỏ nhất thực tế
  it('price change, new variant and removed variant all keep minPrice right', async () => {
    // Chuẩn bị dữ liệu ban đầu
    const { child } = await createBrand();
    const admin = await createAdmin();
    const p = await adminCreate(admin.token, child.id, 'Cát mèo', 'cat-meo', [50000, 30000]);
    const cheap = p.variants.find((v) => v.price === 30000)!;

    // Bước 1: tăng giá biến thể 30000 lên 60000 -> giá thấp nhất mới phải là 50000
    await call('patch', `/api/v1/products/variants/${cheap.id}`, { token: admin.token }).send({
      price: 60000,
    });
    expect(await minPriceOf(p.id)).toEqual({ stored: 50000, actual: 50000 });

    // Bước 2: thêm biến thể mới giá 20000 -> giá thấp nhất mới phải hạ xuống 20000
    const added = await call('post', `/api/v1/products/${p.id}/variants`, {
      token: admin.token,
    }).send({
      sku: 'cat-meo-new',
      price: 20000,
      stockQuantity: 1,
    });
    expect(added.status).toBe(201);
    expect(await minPriceOf(p.id)).toEqual({ stored: 20000, actual: 20000 });

    // Bước 3: xóa biến thể 20000 vừa thêm -> giá thấp nhất quay lại 50000
    expect(
      (
        await call('delete', `/api/v1/products/variants/${added.body.data.id}`, {
          token: admin.token,
        })
      ).status,
    ).toBe(200);
    expect(await minPriceOf(p.id)).toEqual({ stored: 50000, actual: 50000 });
  });

  // Đầu vào: sản phẩm có 2 biến thể cùng giá 40000 (lặp 10 vòng để tăng khả năng phơi bày race condition)
  // Hành động: chạy đồng thời 2 request PATCH hạ giá 2 biến thể xuống 10000 và 20000
  // Kết quả mong đợi: không bị ghi đè sai do tranh chấp; `minPrice` cuối cùng luôn bằng 10000
  it('concurrent price changes on two variants still leave the true minimum (race)', async () => {
    const { child } = await createBrand();
    const admin = await createAdmin();

    for (let round = 0; round < 10; round += 1) {
      const p = await adminCreate(
        admin.token,
        child.id,
        `Đệm ${round}`,
        `dem-${round}`,
        [40000, 40000],
      );
      const [a, b] = p.variants;

      // Cả 2 request cùng hạ giá biến thể của mình tại một thời điểm;
      // sản phẩm bắt buộc phải chốt `minPrice` ở mức thấp hơn là 10000.
      await runConcurrently(2, (i) =>
        call('patch', `/api/v1/products/variants/${i === 0 ? a.id : b.id}`, {
          token: admin.token,
        }).send({ price: i === 0 ? 10000 : 20000 }),
      );
      expect(await minPriceOf(p.id), `round ${round}`).toEqual({
        stored: 10000,
        actual: 10000,
      });
    }
  });
});

// Nhóm test kiểm tra tham số tìm kiếm `q` trên API danh sách sản phẩm công khai
describe('GET /products?q=', () => {
  // Đầu vào: 2 sản phẩm ('Pate mèo vị cá ngừ' và 'Hạt cho chó')
  // Hành động: tìm kiếm với các biến thể không dấu, viết hoa, có dấu và nhiều khoảng trắng
  // Kết quả mong đợi: mọi biến thể từ khóa đều trả về đúng duy nhất 'pate-ca-ngu'
  it('finds products with or without diacritics, in any case', async () => {
    const { child } = await createBrand();
    await createProduct(child.id, { name: 'Pate mèo vị cá ngừ', slug: 'pate-ca-ngu' });
    await createProduct(child.id, { name: 'Hạt cho chó', slug: 'hat-cho' });

    for (const q of ['pate meo', 'PATE MÈO', 'cá ngừ', '  ca   ngu ']) {
      const res = await call(
        'get',
        `/api/v1/products?categorySlug=${BRAND}&q=${encodeURIComponent(q)}`,
      );
      expect(res.status, q).toBe(200);
      expect(
        res.body.data.map((p: { slug: string }) => p.slug),
        q,
      ).toEqual(['pate-ca-ngu']);
      expect(res.body.meta.total).toBe(1);
    }
  });

  // Đầu vào: sản phẩm 'Pate mèo' trong DB và chuỗi tìm kiếm chứa ký tự đặc biệt SQL LIKE ('%%')
  // Hành động: gọi GET /api/v1/products?q=%%
  // Kết quả mong đợi: '%' và '_' được escape thành ký tự thường nên trả về mảng rỗng, không khớp tất cả
  it('treats % and _ as plain characters, not wildcards', async () => {
    const { child } = await createBrand();
    await createProduct(child.id, { name: 'Pate mèo', slug: 'pate-x' });
    const res = await call('get', `/api/v1/products?q=${encodeURIComponent('%%')}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  // Đầu vào: từ khóa `q` không hợp lệ (quá ngắn 1 ký tự, quá dài > 100 ký tự, hoặc chỉ toàn khoảng trắng)
  // Hành động: gọi GET /api/v1/products?q=...
  // Kết quả mong đợi: API từ chối với mã lỗi validation 422
  it.each([['a'], ['x'.repeat(101)], ['  ']])('rejects q=%j with 422', async (q) => {
    const res = await call('get', `/api/v1/products?q=${encodeURIComponent(q)}`);
    expect(res.status).toBe(422);
  });
});

// Nhóm test kiểm tra tham số sắp xếp `sort` và hiệu năng index cho sắp xếp theo giá
describe('GET /products?sort=', () => {
  // Đầu vào: 5 sản phẩm có giá biến thể thấp nhất lần lượt là [30000, 10000, 20000, 10000, 50000]
  // Hành động: lấy lần lượt 3 trang (pageSize=2) theo `sort=price` (tăng dần) và `sort=-price` (giảm dần)
  // Kết quả mong đợi: thứ tự ghép từ các trang chính xác và ổn định, không bị trùng hay sót khi giá bằng nhau
  it('sorts by cheapest variant both ways, stable across pages', async () => {
    const { child } = await createBrand();
    const prices = [30000, 10000, 20000, 10000, 50000];

    for (const [i, price] of prices.entries())
      await createProduct(child.id, {
        slug: `p-${i}`,
        variants: [{ price }, { price: price + 5000 }],
      });

    // Helper đọc trang thứ `n` và trích giá biến thể rẻ nhất của từng sản phẩm
    const page = async (sort: string, n: number) =>
      (
        await call(
          'get',
          `/api/v1/products?categorySlug=${BRAND}&sort=${sort}&pageSize=2&page=${n}`,
        )
      ).body.data.map((p: { variants: { price: number }[] }) => p.variants[0].price);

    const asc = [
      ...(await page('price', 1)),
      ...(await page('price', 2)),
      ...(await page('price', 3)),
    ];
    expect(asc).toEqual([10000, 10000, 20000, 30000, 50000]);

    const desc = [
      ...(await page('-price', 1)),
      ...(await page('-price', 2)),
      ...(await page('-price', 3)),
    ];
    expect(desc).toEqual([50000, 30000, 20000, 10000, 10000]);
  });

  // Đầu vào: giá trị `sort` không nằm trong whitelist (tên cột lạ, chuỗi injection hoặc chuỗi rỗng)
  // Hành động: gọi GET /api/v1/products?sort=...
  // Kết quả mong đợi: API từ chối với mã lỗi 422
  it.each([['name'], ['createdAt'], ['price;drop'], ['']])(
    'rejects sort=%j with 422',
    async (sort) => {
      expect(
        (await call('get', `/api/v1/products?sort=${encodeURIComponent(sort)}`)).status,
      ).toBe(422);
    },
  );

  // Đầu vào: 200 sản phẩm trong bảng `Product` đã cập nhật thống kê bằng `ANALYZE`
  // Hành động: chạy `EXPLAIN` cho truy vấn sắp xếp theo `minPrice` (tạm tắt seqscan cho bảng nhỏ)
  // Kết quả mong đợi: kế hoạch thực thi sử dụng index `Product_status_minPrice_id_idx` thay vì sort toàn bảng
  it('the price sort uses the (status, minPrice, id) index, not a full sort of the table', async () => {
    const { child } = await createBrand();
    for (let i = 0; i < 200; i += 1)
      await createProduct(child.id, { slug: `bulk-${i}`, variants: [{ price: 1000 + i }] });

    await pool.query('ANALYZE "Product"');
    // Bảng test rất nhỏ nên Postgres mặc định ưu tiên quét tuần tự; tắt tạm để kiểm tra việc dùng index
    await pool.query('SET enable_seqscan = off');
    const { rows } = await pool.query(
      `EXPLAIN SELECT id FROM "Product" WHERE status = 'active' ORDER BY "minPrice" ASC NULLS LAST, id ASC LIMIT 24`,
    );
    await pool.query('RESET enable_seqscan');

    const plan = rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toMatch(/Product_status_minPrice_id_idx/);
  });
});

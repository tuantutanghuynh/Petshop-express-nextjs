// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { beforeAll, describe, expect, it } from 'vitest';
import { enableQueryStats, pool, resetQueryStats } from './helpers/db';
import { call } from './helpers/http';
import { createBrand, createProduct, createUser, fillCart } from './helpers/factories';
import prisma from '../../services/prisma';
import { categoryScopeIds } from '../../services/categoryScope.service';

/**
 * Bộ test kiểm tra số lần truy vấn bảng `Category` trong mỗi request và tính nhất quán dữ liệu
 * của cơ chế phân giải cửa hàng (`resolveBrand`) cùng bộ lọc nhánh danh mục (`categoryScopeIds`).
 *
 * Thiết kế (quyết định 2026-11-05 trong `docs/PROGRESS.md`):
 *   - Đọc bảng `Category` đúng 1 lần mỗi request (vì cây danh mục nhỏ), thay vì tra cứu theo slug
 *     rồi mới đọc tiếp toàn bảng — giảm số vòng round-trip tới database.
 *   - KHÔNG cache trong bộ nhớ (in-memory cache), nhờ đó mọi danh mục do admin, script seed hay
 *     một instance khác ghi vào DB sẽ được nhìn thấy ngay ở request tiếp theo.
 */

// Bật extension `pg_stat_statements` một lần trước toàn bộ test trong file để đếm câu SQL
beforeAll(async () => {
  await enableQueryStats();
});

// Helper reset thống kê SQL, chạy hàm mục tiêu, rồi đếm số câu truy vấn đụng tới bảng `"Category"`
async function categoryQueries(run: () => Promise<unknown>): Promise<number> {
  await resetQueryStats();
  await run();
  // Loại trừ chính câu truy vấn vào `pg_stat_statements` và các lệnh `TRUNCATE` dọn dữ liệu test
  const { rows } = await pool.query<{ n: string }>(`
    SELECT COALESCE(sum(calls), 0)::text AS n FROM pg_stat_statements
    WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND query ~ '"Category"' AND query !~* 'pg_stat_statements|TRUNCATE'`);
  return Number(rows[0].n);
}

// Nhóm test đo số lượt truy vấn bảng `Category` trên mỗi request / lần gọi hàm
describe('category reads per request', () => {
  // Đầu vào: người dùng đã có 1 sản phẩm trong giỏ hàng thuộc cửa hàng mặc định
  // Hành động: gọi GET /api/v1/cart (middleware `resolveBrand` sẽ chạy) và đếm số câu SQL vào `Category`
  // Kết quả mong đợi: request trả 200 và chỉ đọc bảng `Category` đúng 1 lần
  it('resolving the shop reads the category table once', async () => {
    const { child } = await createBrand();
    const u = await createUser();
    const p = await createProduct(child.id);
    await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    expect(
      await categoryQueries(async () =>
        expect((await call('get', '/api/v1/cart', { token: u.token })).status).toBe(200),
      ),
    ).toBe(1);
  });

  // Đầu vào: cây danh mục gồm `root` và 1 danh mục con `child`
  // Hành động: gọi trực tiếp `categoryScopeIds(root.slug)` (tách khỏi API sản phẩm vì API đó còn load category của từng sản phẩm)
  // Kết quả mong đợi: chỉ đọc bảng `Category` đúng 1 lần và trả về đủ cả `root.id` lẫn `child.id`
  it('a category filter reads the category table once', async () => {
    // Gọi trực tiếp service vì endpoint danh sách sản phẩm còn tự tải thêm thông tin category của mỗi sản phẩm
    const { root, child } = await createBrand();
    let ids: string[] = [];

    expect(
      await categoryQueries(async () => {
        ids = await categoryScopeIds(root.slug);
      }),
    ).toBe(1);
    expect(ids.sort()).toEqual([root.id, child.id].sort());
  });
});

// Nhóm test đảm bảo hành vi nghiệp vụ không đổi khi tối ưu xuống 1 câu truy vấn và không dùng cache
describe('answers are unchanged', () => {
  // Đầu vào: slug cửa hàng không tồn tại (`khong-co`) và slug của danh mục con (không phải root)
  // Hành động: gọi GET /api/v1/cart với từng header brand tương ứng
  // Kết quả mong đợi: cả hai đều bị từ chối với mã lỗi `BRAND_NOT_FOUND`
  it('refuses an unknown shop and a category that is not a shop root', async () => {
    const { child } = await createBrand();
    const u = await createUser();

    expect(
      (await call('get', '/api/v1/cart', { token: u.token, brand: 'khong-co' })).body.error
        .code,
    ).toBe('BRAND_NOT_FOUND');
    expect(
      (await call('get', '/api/v1/cart', { token: u.token, brand: child.slug })).body.error
        .code,
    ).toBe('BRAND_NOT_FOUND');
  });

  // Đầu vào: cửa hàng hợp lệ nhưng tham số lọc `categorySlug=khong-co` không tồn tại
  // Hành động: gọi GET /api/v1/products?categorySlug=khong-co
  // Kết quả mong đợi: API trả về mã lỗi `CATEGORY_NOT_FOUND`
  it('refuses an unknown category filter', async () => {
    await createBrand();
    expect(
      (await call('get', '/api/v1/products?categorySlug=khong-co')).body.error.code,
    ).toBe('CATEGORY_NOT_FOUND');
  });

  // Đầu vào: danh mục mới `moi-tao` được chèn trực tiếp vào DB (mô phỏng tiến trình khác như script seed)
  // Hành động: gọi GET /api/v1/products?categorySlug=moi-tao ngay ở request kế tiếp
  // Kết quả mong đợi: vì không cache trong bộ nhớ nên API thấy ngay danh mục mới và trả về 200
  it('sees a category created by another process on the very next request', async () => {
    const { child } = await createBrand();
    expect((await call('get', `/api/v1/products?categorySlug=${child.slug}`)).status).toBe(
      200,
    );

    // Ghi thẳng vào database, giống cách một script seed ở tiến trình khác thao tác
    const fresh = await prisma.category.create({
      data: { slug: 'moi-tao', name: 'Mới tạo', parentId: child.id },
    });

    const res = await call('get', `/api/v1/products?categorySlug=${fresh.slug}`);
    expect(res.status).toBe(200);
  });
});

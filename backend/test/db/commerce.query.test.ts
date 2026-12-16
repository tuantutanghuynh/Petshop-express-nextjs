// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
import { beforeAll, describe, expect, it } from 'vitest';
import {
  pool,
  appQueryCount,
  enableQueryStats,
  resetQueryStats,
} from './helpers/db';
import { call } from './helpers/http';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { writeMetric } from './helpers/metrics';

// =============================================================================================
// Bộ test đánh giá hiệu năng truy vấn SQL cho các luồng đọc dữ liệu thương mại (commerce reads).
//
// Các quy tắc hiệu năng được kiểm tra trong file này:
//   1. Chống lỗi N+1 query: số lượng câu lệnh SQL gửi xuống PostgreSQL cho các API danh sách
//      không được tăng theo số lượng bản ghi trả về (đo bằng pg_stat_statements).
//   2. Phân trang ổn định (stable pagination): khi nhiều đơn hàng có cùng thời điểm createdAt,
//      việc duyệt từng trang phải có tiêu chí phụ (id tie-breaker) để không bị sót hoặc trùng đơn.
//   3. Sử dụng index trên bảng lớn: với bảng Order có 20.000 dòng đã chạy ANALYZE, các truy vấn
//      nóng (tra cứu theo mã đơn, đơn hàng của tôi, worker quét đơn hết hạn) phải đi qua Index,
//      tuyệt đối không quét tuần tự toàn bảng (Seq Scan).
// =============================================================================================

// Bật extension pg_stat_statements một lần trước khi chạy toàn bộ suite để đếm số query thực thi
beforeAll(async () => {
  await enableQueryStats();
});

// Helper đo số lượng câu lệnh SQL ứng dụng gửi xuống DB trong 1 lần gọi API (yêu cầu API trả 200)
async function countQueries(
  run: () => Promise<{ status: number }>,
): Promise<number> {
  await resetQueryStats();
  const res = await run();
  expect(res.status).toBe(200);
  return appQueryCount();
}

// =============================================================================================
// Nhóm 1: Kiểm tra không bị lỗi N+1 query trên các endpoint đọc giỏ hàng, đơn hàng và báo giá
// =============================================================================================
describe('no N+1 on commerce reads', () => {
  // Bối cảnh: Tạo 2 giỏ hàng lần lượt có 1 sản phẩm và 20 sản phẩm khác nhau.
  // Hành động: Gọi GET /api/v1/cart cho từng giỏ và đếm số câu SQL bằng pg_stat_statements.
  // Mong đợi: Số lượng câu SQL khi giỏ có 20 dòng bằng đúng lúc giỏ chỉ có 1 dòng.
  it('GET /cart sends the same number of queries for 1 line and for 20 lines', async () => {
    const { child } = await createBrand();
    const counts: Record<string, number> = {};

    // So sánh số query giữa 2 kích thước dữ liệu: n = 1 và n = 20
    for (const n of [1, 20]) {
      const u = await createUser();
      const lines = [];
      for (let i = 0; i < n; i += 1) {
        const p = await createProduct(child.id);
        lines.push({ variantId: p.variants[0].id, quantity: 1 });
      }
      await fillCart(u.id, lines);
      counts[`lines=${n}`] = await countQueries(() =>
        call('get', '/api/v1/cart', { token: u.token }),
      );
    }

    // Ghi metric đo đạc và khẳng định không phát sinh thêm query khi tăng số dòng giỏ hàng
    writeMetric('cart-query-count', counts);
    expect(counts['lines=20']).toBe(counts['lines=1']);
  });

  // Bối cảnh: Lần lượt tạo 1 đơn hàng và 20 đơn hàng COD cho cùng một khách hàng.
  // Hành động: Gọi GET /api/v1/orders (khách) và GET /api/v1/orders/admin/list (admin) với pageSize=50.
  // Mong đợi: Số câu SQL của cả 2 API ở mốc 20 đơn bằng đúng mốc 1 đơn (không query lặp theo từng đơn).
  it('GET /orders (mine) and GET /orders/admin/list do not grow with the number of orders', async () => {
    const { child } = await createBrand();
    const p = await createProduct(child.id, { variants: [{ stock: 1000 }] });
    const admin = await createAdmin();
    const counts: Record<string, number> = {};

    for (const n of [1, 20]) {
      // Xoá sạch bảng Order trước mỗi mốc để đảm bảo danh sách admin chỉ chứa đúng n đơn
      await pool.query('TRUNCATE "Order", "OrderItem" CASCADE');
      const u = await createUser();
      for (let i = 0; i < n; i += 1) {
        await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);
        await call('post', '/api/v1/orders', { token: u.token }).send(
          orderBody('COD'),
        );
      }

      counts[`mine,orders=${n}`] = await countQueries(() =>
        call('get', '/api/v1/orders?pageSize=50', { token: u.token }),
      );
      counts[`admin,orders=${n}`] = await countQueries(() =>
        call('get', '/api/v1/orders/admin/list?pageSize=50', {
          token: admin.token,
        }),
      );
    }

    // Ghi metric và xác minh cả hai API lấy danh sách đơn đều có số query cố định O(1)
    writeMetric('order-list-query-count', counts);
    expect(counts['mine,orders=20']).toBe(counts['mine,orders=1']);
    expect(counts['admin,orders=20']).toBe(counts['admin,orders=1']);
  });

  // Bối cảnh: Lần lượt tạo 1 và 20 yêu cầu báo giá (quote requests) trong DB.
  // Hành động: Admin gọi GET /api/v1/quote-requests/admin/list?pageSize=50 và đo số câu SQL.
  // Mong đợi: Số lượng câu SQL khi có 20 yêu cầu bằng đúng khi chỉ có 1 yêu cầu.
  it('GET /quote-requests/admin/list does not grow with the number of requests', async () => {
    const { child } = await createBrand();
    const p = await createProduct(child.id);
    const admin = await createAdmin();
    const counts: Record<string, number> = {};

    for (const n of [1, 20]) {
      // Làm trống bảng QuoteRequest để so sánh công bằng giữa n = 1 và n = 20
      await pool.query('TRUNCATE "QuoteRequest"');
      for (let i = 0; i < n; i += 1) {
        await call('post', '/api/v1/quote-requests').send({
          customerName: 'Khách',
          phone: '0900000000',
          address: 'HCM',
          items: [{ variantId: p.variants[0].id, quantity: 1 }],
        });
      }

      counts[`quotes=${n}`] = await countQueries(() =>
        call('get', '/api/v1/quote-requests/admin/list?pageSize=50', {
          token: admin.token,
        }),
      );
    }

    writeMetric('quote-list-query-count', counts);
    expect(counts['quotes=20']).toBe(counts['quotes=1']);
  });
});

// =============================================================================================
// Nhóm 2: Kiểm tra tính ổn định khi phân trang danh sách đơn hàng trùng mốc thời gian
// =============================================================================================
describe('stable pagination of orders', () => {
  // Bối cảnh: Chèn 95 đơn hàng của cùng một user với cùng giá trị createdAt = now() trong 1 lệnh INSERT.
  // Hành động: Duyệt lần lượt từ trang 1 đến trang 10 (mỗi trang 10 đơn) qua GET /api/v1/orders.
  // Mong đợi: Thu được đúng 95 đơn hàng phân biệt và 0 đơn bị lặp lại giữa các trang.
  it('walking "my orders" page by page returns every order exactly once when they share a timestamp', async () => {
    // Chuẩn bị: tạo user và bơm 95 đơn hàng có chung mốc thời gian createdAt
    const u = await createUser();
    await createBrand();
    await pool.query(
      `INSERT INTO "Order" (id, code, "userId", "brandSlug", "orderStatus", "paymentMethod", "paymentStatus", subtotal, "grandTotal", "shippingAddress", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), 'NP-T-' || g, $1, 'petshop', 'CONFIRMED', 'COD', 'UNPAID', 1000, 1000, '{}', now(), now()
       FROM generate_series(1, 95) g`,
      [u.id],
    );
    await pool.query('ANALYZE "Order"');

    // Gọi API duyệt qua cả 10 trang và đếm số lần xuất hiện của mỗi order id
    const seen = new Map<string, number>();
    for (let page = 1; page <= 10; page += 1) {
      const res = await call('get', `/api/v1/orders?page=${page}&pageSize=10`, {
        token: u.token,
      });
      for (const o of res.body.data) seen.set(o.id, (seen.get(o.id) ?? 0) + 1);
    }

    // Kiểm tra kết quả: đủ 95 đơn duy nhất và không có bất kỳ đơn nào xuất hiện quá 1 lần
    expect({
      distinct: seen.size,
      duplicated: [...seen.values()].filter((n) => n > 1).length,
    }).toEqual({ distinct: 95, duplicated: 0 });
  });
});

// =============================================================================================
// Nhóm 3: Kiểm tra kế hoạch thực thi (EXPLAIN) để đảm bảo các truy vấn nóng dùng Index trên 20.000 đơn
// =============================================================================================
describe('index use on a large Order table (20 000 rows)', () => {
  // Helper bơm 20.000 dòng dữ liệu giả vào bảng Order và chạy ANALYZE.
  // Lưu ý: phải seed bên trong từng test vì hook beforeEach của suite luôn TRUNCATE mọi bảng;
  // nếu seed ở beforeAll thì bảng sẽ trống rỗng và kết quả EXPLAIN không còn ý nghĩa.
  async function seedOrders(): Promise<string> {
    const u = await createUser();
    // Người dùng thứ hai sở hữu phần lớn đơn hàng để tập "đơn của tôi" chỉ chiếm tỷ lệ nhỏ thực tế
    const someoneElse = await createUser();
    const userId = u.id;
    await pool.query(
      `INSERT INTO "Order" (id, code, "userId", "brandSlug", "orderStatus", "paymentMethod", "paymentStatus", subtotal, "grandTotal", "shippingAddress", "expiresAt", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), 'NP-X-' || g, CASE WHEN g % 200 = 0 THEN $1 ELSE $2 END, 'petshop',
              CASE WHEN g % 50 = 0 THEN 'PENDING_PAYMENT' ELSE 'CONFIRMED' END, 'COD', 'UNPAID', 1000, 1000, '{}',
              CASE WHEN g % 50 = 0 THEN now() + interval '1 day' END, now() - (g || ' minutes')::interval, now()
       FROM generate_series(1, 20000) g`,
      [userId, someoneElse.id],
    );
    await pool.query('ANALYZE "Order"');
    return userId;
  }

  // Helper chạy EXPLAIN trên câu SQL truyền vào và gộp toàn bộ query plan thành một chuỗi văn bản
  async function plan(sql: string, params: unknown[] = []) {
    const { rows } = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN ${sql}`,
      params,
    );
    return rows.map((r) => r['QUERY PLAN']).join('\n');
  }

  // Bối cảnh: Bảng Order có 20.000 dòng đã cập nhật thống kê (ANALYZE).
  // Hành động: Chạy EXPLAIN cho câu lệnh tìm 1 đơn hàng theo mã đơn (code = 'NP-X-123').
  // Mong đợi: PostgreSQL sử dụng unique index trên cột code, không xuất hiện Seq Scan on "Order".
  it('looking up an order by its code uses the unique index', async () => {
    await seedOrders();
    const p = await plan(`SELECT id FROM "Order" WHERE code = 'NP-X-123'`);
    writeMetric('plan-order-by-code', { p });
    expect(p).not.toMatch(/Seq Scan on "Order"/);
  });

  // Bối cảnh: Bảng Order có 20.000 dòng, trong đó user mục tiêu chỉ sở hữu 1/200 số đơn (~100 đơn).
  // Hành động: Chạy EXPLAIN cho truy vấn lấy 10 đơn mới nhất của user theo (userId, brandSlug).
  // Mong đợi: PostgreSQL dùng index (userId, createdAt), không quét tuần tự toàn bảng Order.
  it('"my orders" (userId, newest first) uses the (userId, createdAt) index', async () => {
    const userId = await seedOrders();
    const p = await plan(
      `SELECT id FROM "Order" WHERE "userId" = $1 AND "brandSlug" = 'petshop' ORDER BY "createdAt" DESC, id DESC LIMIT 10`,
      [userId],
    );
    writeMetric('plan-my-orders', { p });
    expect(p).not.toMatch(/Seq Scan on "Order"/);
  });

  // Bối cảnh: Bảng Order có 20.000 dòng, trong đó 2% đơn ở trạng thái PENDING_PAYMENT có expiresAt.
  // Hành động: Chạy EXPLAIN cho truy vấn của worker quét đơn hết hạn mỗi 15 phút.
  // Mong đợi: PostgreSQL dùng index (bitmap/index scan) thay vì Seq Scan toàn bộ bảng Order,
  //           đồng thời ngăn hồi quy nếu sau này có thay đổi schema/index làm mất đường quét nhanh.
  it('the expiry sweeper (PENDING_PAYMENT and expiresAt < now) does not scan the whole table every 15 minutes', async () => {
    // Thực đo: PostgreSQL xử lý truy vấn này thông qua index (brandSlug, orderStatus) bằng bitmap scan
    // thay vì sequential scan, nên hiện tại chưa cần thêm index mới. Test này bảo vệ chống hồi quy.
    await seedOrders();
    const p = await plan(
      `SELECT id FROM "Order" WHERE "orderStatus" = 'PENDING_PAYMENT' AND "expiresAt" < now()`,
    );
    writeMetric('plan-sweeper', { p });
    expect(p).not.toMatch(/Seq Scan on "Order"/);
  });
});

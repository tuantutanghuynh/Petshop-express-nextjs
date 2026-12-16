// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử khói (smoke test) cho hạ tầng database dùng trong test (DB test harness).
 * Mục tiêu: xác nhận môi trường test hoạt động đúng trước khi các bộ test nghiệp vụ dựa vào nó:
 *  - Ứng dụng (Prisma) và pool test cùng kết nối vào một database tạm (`petshop_test`), không đụng DB thật.
 *  - Các migration của Prisma tạo đủ toàn bộ bảng mà mã nguồn sử dụng.
 *  - Dữ liệu được dọn sạch (các bảng rỗng) ở đầu mỗi test case.
 *  - Endpoint `/health/ready` và giới hạn timeout truy vấn hoạt động đúng.
 */
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { pool } from './helpers/db';
import { call } from './helpers/http';
import { createBrand, createProduct } from './helpers/factories';

// Nhóm kiểm thử xác minh hạ tầng DB test (kết nối, lược đồ bảng và trạng thái sạch ban đầu).
describe('DB test harness', () => {
  // Bối cảnh: ghi 1 sản phẩm qua Prisma (factory) → Hành động: truy vấn tên DB qua pool và gọi API GET sản phẩm
  // → Kết quả mong đợi: pool đang nối vào `petshop_test` và API trả về đúng sản phẩm vừa tạo (200).
  it('connects the app and the test pool to the same disposable database', async () => {
    // Kiểm tra pool test đang trỏ đúng tới database tạm dùng cho kiểm thử
    const { rows } = await pool.query<{ db: string }>('SELECT current_database() AS db');
    expect(rows[0].db).toBe('petshop_test');

    // Chuẩn bị dữ liệu qua Prisma client của ứng dụng
    const { child } = await createBrand();
    const product = await createProduct(child.id);

    // Đọc lại sản phẩm vừa tạo qua HTTP API để chứng minh Prisma của app và pool test dùng chung 1 DB
    const res = await call('get', `/api/v1/products/${product.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(product.id);
  });

  // Bối cảnh: DB test được khởi tạo chỉ từ `prisma/migrations` → Hành động: liệt kê các bảng trong schema `public`
  // → Kết quả mong đợi: tồn tại đầy đủ các bảng nghiệp vụ quan trọng mà code backend cần.
  it('builds every table the code expects from prisma/migrations alone', async () => {
    // Lấy danh sách tên tất cả các bảng hiện có trong schema public
    const { rows } = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    const tables = rows.map((r) => r.tablename);

    // Kiểm tra từng bảng cốt lõi đều đã được migration tạo ra
    for (const t of [
      'Order',
      'OrderItem',
      'Cart',
      'CartItem',
      'QuoteRequest',
      'SiteSetting',
      'PasswordResetToken',
    ]) {
      expect(tables).toContain(t);
    }
  });

  // Bối cảnh: test trước vừa chèn 1 sản phẩm vào bảng Product → Hành động: đếm số dòng bảng Product ở đầu test mới
  // → Kết quả mong đợi: số lượng bằng '0', chứng tỏ dữ liệu đã được làm sạch giữa các test.
  it('starts every test with empty tables', async () => {
    const { rows } = await pool.query<{ n: string }>('SELECT count(*)::text AS n FROM "Product"');
    expect(rows[0].n).toBe('0');
  });
});

// Nhóm kiểm thử kiểm tra trạng thái sẵn sàng (readiness) và giới hạn thời gian chạy câu lệnh SQL của Prisma client dùng chung.
describe('database readiness and limits', () => {
  // Bối cảnh: database đang hoạt động bình thường → Hành động: gọi GET /health/ready
  // → Kết quả mong đợi: trả về HTTP 200 với `{ status: 'ready' }`.
  it('reports ready while the database answers', async () => {
    const res = await call('get', '/health/ready', { brand: null });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready' });
  });

  // Bối cảnh: DB có cấu hình giới hạn statement timeout → Hành động: chạy câu lệnh `pg_sleep(11)` kéo dài 11 giây
  // → Kết quả mong đợi: câu lệnh bị PostgreSQL hủy và ném lỗi khớp `statement timeout`.
  it(
    'cancels a statement that runs longer than the timeout',
    async () => {
      await expect(prisma.$queryRaw`SELECT 1 FROM pg_sleep(11)`).rejects.toThrow(
        /statement timeout/i,
      );
    },
    20_000,
  );
});

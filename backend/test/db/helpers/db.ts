// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Tiện ích làm việc trực tiếp với PostgreSQL qua `pg.Pool` dành riêng cho mã nguồn test,
 * tách biệt hoàn toàn với Prisma client của ứng dụng.
 *
 * Bộ test cần pool riêng cho 3 việc mà Prisma client của app không làm thay được:
 * 1. Xoá trắng dữ liệu giữa các bài test (`TRUNCATE`).
 * 2. Đọc thẳng các bất biến (invariant) từ bảng DB để assertion không bao giờ phải
 *    tin tưởng vào chính đoạn code ứng dụng mà nó đang kiểm tra.
 * 3. Mở nhiều kết nối độc lập để điều phối từng bước giữa hai transaction chạy song song
 *    (ví dụ trong `stock.isolation.test.ts`).
 */
import { Pool } from 'pg';

// Cố ý cấu hình `max: 40` rộng rãi: nếu pool nhỏ hơn số client đồng thời mà bài test mở ra,
// các client sẽ phải xếp hàng chờ kết nối và race condition sẽ không bao giờ xảy ra — dẫn tới
// kết quả "xanh" giả tạo không chứng minh được gì.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 40,
});

// Cache danh sách tên bảng trong schema public để không phải truy vấn pg_tables lặp lại mỗi test
let tableList: string | null = null;

/**
 * Xoá sạch dữ liệu mọi bảng (trừ `_prisma_migrations`) và reset toàn bộ sequence.
 * Tên bảng được lấy trực tiếp từ catalog của PostgreSQL (không phải đầu vào người dùng),
 * nên việc nội suy chuỗi để ghép câu lệnh TRUNCATE ở đây hoàn toàn an toàn.
 */
export async function resetDb(): Promise<void> {
  if (tableList === null) {
    const { rows } = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    tableList = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  }

  if (tableList) {
    await pool.query(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
  }
}

// Đóng toàn bộ kết nối trong pool khi test suite kết thúc
export async function closeDb(): Promise<void> {
  await pool.end();
}

// ---- Các hàm đọc bất biến (Invariant readers) ----------------------------------------------
// Các câu truy vấn nhỏ, tường minh dùng trong assertion. Tên cột được bọc dấu nháy kép vì
// Prisma tạo bảng trong PostgreSQL với định danh dạng camelCase.

// Đọc trực tiếp số lượng tồn kho (`stock`) và số lượng đang giữ chỗ (`reserved`) của 1 biến thể
export async function variantStock(
  variantId: string,
): Promise<{ stock: number; reserved: number }> {
  const { rows } = await pool.query<{
    stockQuantity: number;
    reservedQuantity: number;
  }>(
    `SELECT "stockQuantity", "reservedQuantity" FROM "ProductVariant" WHERE id = $1`,
    [variantId],
  );
  return { stock: rows[0].stockQuantity, reserved: rows[0].reservedQuantity };
}

// Đếm số bản ghi trong một bảng bất kỳ theo điều kiện WHERE và tham số tuỳ chọn
export async function countRows(
  table: string,
  where = 'TRUE',
  params: unknown[] = [],
): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`,
    params,
  );
  return Number(rows[0].n);
}

// Đọc nguyên dòng dữ liệu của một đơn hàng theo `id` từ bảng Order
export async function orderRow(id: string) {
  const { rows } = await pool.query(`SELECT * FROM "Order" WHERE id = $1`, [
    id,
  ]);
  return rows[0];
}

// ---- Đếm số lượng câu truy vấn SQL (kiểm tra hiệu năng truy vấn) ---------------------------
// `pg_stat_statements` đã được nạp sẵn bởi `global-setup.ts`. Reset bộ đếm ngay trước khi gọi
// request và đọc lại ngay sau đó giúp biết chính xác request đó đã bắn bao nhiêu câu SQL.
// Các câu lệnh nội bộ của test (TRUNCATE, chính pg_stat_statements, BEGIN/COMMIT...) được lọc bỏ.

// Kích hoạt extension pg_stat_statements trên database test (nếu chưa bật)
export async function enableQueryStats(): Promise<void> {
  await pool.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
}

// Đặt lại toàn bộ bộ đếm thống kê câu truy vấn về 0 trước khi đo một request
export async function resetQueryStats(): Promise<void> {
  await pool.query('SELECT pg_stat_statements_reset()');
}

// Tổng hợp số lần thực thi SQL của ứng dụng trong DB hiện tại (đã loại trừ lệnh hệ thống/test)
export async function appQueryCount(): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(`
    SELECT COALESCE(sum(calls), 0)::text AS n
    FROM pg_stat_statements
    WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND query !~* 'pg_stat_statements|TRUNCATE|^\\s*(BEGIN|COMMIT|ROLLBACK|SET|SHOW|DEALLOCATE)'
      AND query !~* 'pg_catalog|information_schema'`);
  return Number(rows[0].n);
}

// ---- Ép thứ tự xảy ra sự kiện trong DB (Trigger tạm thời) ----------------------------------
/**
 * Gắn tạm một trigger PL/pgSQL lên bảng `table`, thực thi `fn`, rồi luôn gỡ trigger
 * bất kể thành công hay lỗi.
 * `body` là đoạn mã PL/pgSQL chạy trước mỗi dòng khớp sự kiện:
 * - `PERFORM pg_sleep(0.3)`: giữ thao tác ghi mở lâu hơn để request khác chen vào đúng lúc đó.
 * - `RAISE EXCEPTION`: ép một dòng ghi thất bại để kiểm tra rollback transaction.
 */
export async function withTrigger<T>(
  table: string,
  event: 'INSERT' | 'UPDATE' | 'INSERT OR UPDATE',
  body: string,
  fn: () => Promise<T>,
): Promise<T> {
  await pool.query(
    `CREATE OR REPLACE FUNCTION test_trigger_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body}; RETURN NEW; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER test_trigger BEFORE ${event} ON "${table}" FOR EACH ROW EXECUTE FUNCTION test_trigger_fn()`,
  );

  try {
    return await fn();
  } finally {
    // Luôn dọn sạch trigger và function tạm để không ảnh hưởng tới các bài test sau
    await pool.query(`DROP TRIGGER test_trigger ON "${table}"`);
    await pool.query('DROP FUNCTION test_trigger_fn()');
  }
}

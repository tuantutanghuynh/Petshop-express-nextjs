// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
// File setup dùng chung chạy trước MỌI file test DB của Vitest:
// 1. Gán `process.env.DATABASE_URL` từ container Postgres dùng tạm (`inject('databaseUrl')`)
//    TRƯỚC KHI các import của file test được thực thi.
// 2. Chạy hàng rào bảo vệ `assertTestDatabase()` để tuyệt đối ngăn chạy test nhầm vào DB thật.
// 3. Làm sạch toàn bộ bảng trước mỗi test (`beforeEach`) và đóng kết nối DB sau khi chạy xong (`afterAll`).

import { afterAll, beforeEach, inject } from 'vitest';

// Gán `DATABASE_URL` ngay tại đầu file (trước khi bất kỳ module nào của `app` được nạp).
// Thứ tự này rất quan trọng: `config/env.ts` chỉ đọc `DATABASE_URL` đúng một lần tại thời điểm import
// khi `services/prisma.ts` được nạp lần đầu. Đặt biến môi trường ở đây đảm bảo Prisma luôn kết nối
// vào container Postgres dùng tạm thay vì đọc nhầm từ `backend/.env` (dotenv không ghi đè biến đã tồn tại).
process.env.DATABASE_URL = inject('databaseUrl');

// Hàng rào an toàn kiểm tra trực tiếp trên giá trị `DATABASE_URL` thực tế:
// - `NODE_ENV` bắt buộc phải là `"test"`.
// - Tên database trong đường dẫn URL phải chứa chữ `"test"`.
// - Host bắt buộc phải là máy cục bộ loopback (`127.0.0.1` hoặc `localhost`).
// Nhờ kiểm tra cả host, ngay cả khi ai đó lỡ copy URL production có chứa chữ "test" vẫn bị chặn lại.
function assertTestDatabase(): void {
  const raw = process.env.DATABASE_URL ?? '';
  let dbName = '';
  let host = '';

  try {
    const parsed = new URL(raw);
    dbName = parsed.pathname;
    host = parsed.hostname;
  } catch {
    // Nếu URL không hợp lệ, `dbName` và `host` giữ nguyên rỗng nên bước kiểm tra bên dưới sẽ chặn lại
  }

  const isLoopback = host === '127.0.0.1' || host === 'localhost';
  if (process.env.NODE_ENV !== 'test' || !/test/i.test(dbName) || !isLoopback) {
    throw new Error(
      'Refusing to run: NODE_ENV must be "test" and DATABASE_URL must be a loopback database whose name contains "test".',
    );
  }
}

// Chạy kiểm tra an toàn ngay lập tức trước khi bất kỳ test hay kết nối DB nào được mở.
assertTestDatabase();

// Các helper DB được import động (lazy import bên trong hook) để đảm bảo lệnh gán biến môi trường
// ở trên luôn chạy trước khi có bất kỳ kết nối nào được khởi tạo. Import tĩnh ở đầu file sẽ bị hoist
// lên trên lệnh gán đó (và backend biên dịch sang CommonJS nên không dùng top-level await).

// Mọi test đều bắt đầu từ các bảng trống hoàn toàn: không test nào phụ thuộc vào dữ liệu dư thừa
// của test trước, giúp toàn bộ bộ test chạy an toàn ở bất kỳ thứ tự nào (`--sequence.shuffle`).
beforeEach(async () => {
  const { resetDb } = await import('./helpers/db');
  await resetDb();
});

// Sau khi chạy hết tất cả test trong file, ngắt kết nối Prisma và đóng pool `pg` để tiến trình thoát gọn.
afterAll(async () => {
  const { default: prisma } = await import('../../services/prisma');
  const { closeDb } = await import('./helpers/db');
  await prisma.$disconnect();
  await closeDb();
});

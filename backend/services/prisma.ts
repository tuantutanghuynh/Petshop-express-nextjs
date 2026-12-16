// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 10/18] Xem: docs/REBUILD_INDEX.md
// Khởi tạo và export instance PrismaClient dùng chung cho toàn bộ backend.
// Mọi service/controller phải import từ đây thay vì tự tạo PrismaClient riêng.

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { databaseUrl, dbPoolMax } from '../config/env';

// Prisma 7 không tự mở kết nối mà bắt buộc dùng driver adapter (`pg` pool gắn tại đây, phần
// datasource trong schema.prisma không còn `url` mà đã chuyển sang prisma.config.ts). Tự gọi
// `new PrismaClient()` ở nơi khác sẽ lỗi thiếu adapter hoặc mở thêm connection pool thứ hai.
if (!databaseUrl) {
  throw new Error('Thiếu DATABASE_URL — server không thể khởi động mà không có database.');
}

// Giới hạn cho connection pool (spec v2 §3.3) để tránh request chờ kết nối vô hạn hoặc query treo
// giữ kết nối mãi mãi. `statement_timeout` đặt thấp hơn timeout 15 giây của transaction checkout
// để câu lệnh treo tự fail và nhả row lock; các job dài (seed, báo cáo) không chạy qua client này.
const CONNECT_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const STATEMENT_TIMEOUT_MS = 10_000;

const adapter = new PrismaPg({
  connectionString: databaseUrl,
  max: dbPoolMax,
  connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  idleTimeoutMillis: IDLE_TIMEOUT_MS,
  statement_timeout: STATEMENT_TIMEOUT_MS,
});

export const prisma = new PrismaClient({ adapter });

export default prisma;

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Thiết lập toàn cục (Global Setup) cho toàn bộ bộ test cơ sở dữ liệu của Vitest.
 * Khởi chạy MỘT container PostgreSQL dùng một lần trước khi suite bắt đầu và tự động
 * tắt/dọn dẹp sau khi toàn bộ bài test chạy xong.
 *
 * Vì sao phải dùng container thay vì dùng lại DB dev ở cổng :5434?
 * - Bộ test chạy `TRUNCATE` xoá trắng mọi bảng trước mỗi bài test; nếu trỏ vào DB có
 *   dữ liệu thật sẽ làm mất toàn bộ dữ liệu, nên chỉ DB tạm mới thực sự an toàn.
 * - Các bài test race condition chỉ có ý nghĩa khi chạy trên PostgreSQL thật (có khoá dòng
 *   row lock và mức cô lập READ COMMITTED thật) — dùng mock hoặc SQLite sẽ khiến mọi
 *   bài test race đều pass giả tạo.
 *
 * Image `postgres:15-alpine` trùng khớp với môi trường production (xem docker-compose.yml)
 * để hành vi khoá hoàn toàn giống nhau. `max_connections` được nâng cao cho các test mở
 * nhiều kết nối đồng thời, và `pg_stat_statements` được nạp sẵn để các bài test hiệu năng
 * có thể đếm chính xác mọi câu SQL mà một request gửi đi.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

// Khai báo kiểu cho context chia sẻ từ global-setup sang các file test của Vitest
declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// Giữ tham chiếu tới container đang chạy để đóng lại trong bước teardown
let container: StartedPostgreSqlContainer | undefined;

export default async function setup(
  project: TestProject,
): Promise<() => Promise<void>> {
  // Khởi tạo container PostgreSQL 15 tạm thời kèm các cờ tối ưu cho kiểm thử đồng thời & đếm query
  container = await new PostgreSqlContainer('postgres:15-alpine')
    .withDatabase('petshop_test')
    .withUsername('test')
    .withPassword('test')
    .withCommand([
      'postgres',
      '-c',
      'max_connections=300',
      '-c',
      'shared_preload_libraries=pg_stat_statements',
      // Tắt fsync hoàn toàn an toàn với DB dùng một lần, giúp TRUNCATE và insert nhanh hơn nhiều
      '-c',
      'fsync=off',
    ])
    .start();

  // Testcontainers trả về host đã ánh xạ; ép hostname về 127.0.0.1 để chốt an toàn loopback
  // trong `test/db/setup.ts` xác nhận chắc chắn ta không kết nối nhầm tới server từ xa.
  const url = new URL(container.getConnectionUri());
  url.hostname = '127.0.0.1';
  const databaseUrl = url.toString();

  // Dựng schema bằng cách chạy lại toàn bộ `prisma/migrations` giống hệt production
  // (`migrate deploy`), không dùng `db push`. Cách này đồng thời kiểm chứng bộ migration
  // đầy đủ (trước 2026-10-12 từng bị thiếu 7 bảng) và đảm bảo các ràng buộc CHECK chỉ nằm
  // trong file SQL migration thực sự tồn tại trong DB test.
  // Gán rõ `DIRECT_URL` để `prisma.config.ts` không bao giờ rơi về đọc `backend/.env`.
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '..', '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl },
    stdio: 'pipe',
  });

  // Truyền chuỗi kết nối DB cho các worker chạy test sử dụng qua `inject('databaseUrl')`
  project.provide('databaseUrl', databaseUrl);

  // Hàm dọn dẹp: Vitest tự gọi sau khi tất cả các file test đã hoàn tất
  return async () => {
    await container?.stop();
  };
}

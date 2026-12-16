// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
// Cấu hình Vitest cho bộ test tích hợp chạy với PostgreSQL thật qua Testcontainers
// (khởi tạo tại test/db/global-setup.ts). Tách riêng khỏi vitest.config.ts để `npm test` luôn nhanh
// và không cần DB, còn `npm run test:db` yêu cầu Docker.

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/db/global-setup.ts'],
    setupFiles: ['./test/db/setup.ts'],
    include: ['test/db/**/*.test.ts'],
    // Tắt chạy song song giữa các file vì mọi test dùng chung một DB và TRUNCATE dữ liệu giữa mỗi bài test.
    fileParallelism: false,
    // Tăng timeout để đủ thời gian khởi động container, chạy `prisma db push` và các kịch bản stress test lặp 20 lần.
    testTimeout: 60_000,
    hookTimeout: 180_000,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test_access_secret_do_not_use_elsewhere',
      JWT_REFRESH_SALT: 'test_refresh_secret_do_not_use_elsewhere',
      FRONTEND_URLS: 'http://localhost:3000',
      // Ảnh đánh giá phải nằm trên cloud giả lập này (services/review.service.ts), không dùng cloud thật từ .env.
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      // Một số test đỏ cố tình tái hiện bug sản phẩm nên vẫn cần xuất báo cáo coverage khi fail.
      reportOnFailure: true,
      include: [
        'app.ts',
        'controllers/**',
        'middlewares/**',
        'routes/**',
        'services/**',
        'utils/**',
        'workers/**',
      ],
    },
  },
});

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
// Cấu hình Vitest cho bộ test nhanh không cần cơ sở dữ liệu (chạy bằng `npm test`).
// DATABASE_URL cố tình trỏ tới địa chỉ không kết nối được để test nào lỡ gọi Prisma sẽ fail ngay
// thay vì chạm vào DB thật. Các biến `env` dưới đây được nạp trước `dotenv.config()` trong config/env.ts,
// và dotenv không ghi đè biến đã tồn tại nên file `backend/.env` của môi trường dev không bao giờ bị dùng.

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts'],
    // Thư mục test/db/** cần PostgreSQL thật nên chạy riêng bằng vitest.db.config.ts (`npm run test:db`).
    exclude: ['test/db/**', 'node_modules/**'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/petshop_test',
      JWT_ACCESS_SECRET: 'test_access_secret_do_not_use_elsewhere',
      JWT_REFRESH_SALT: 'test_refresh_secret_do_not_use_elsewhere',
      FRONTEND_URLS: 'http://localhost:3000',
      // Ảnh đánh giá phải nằm trên cloud giả lập này (services/review.service.ts), không dùng cloud thật từ .env.
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      include: [
        'app.ts',
        'middlewares/**',
        'routes/**',
        'services/jwt.service.ts',
        'utils/**',
      ],
    },
  },
});

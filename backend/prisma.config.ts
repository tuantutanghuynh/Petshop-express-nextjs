// [Giai đoạn 0 — Backend: Hạ tầng DB & Prisma Schema | Bước 1/2] Xem: docs/REBUILD_INDEX.md
// Cấu hình Prisma CLI: khai báo vị trí schema, thư mục migration và biến môi trường kết nối DB.
// File do Prisma sinh sẵn, yêu cầu đã cài đặt `prisma` và `dotenv`.

import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  engine: "classic",
  datasource: {
    url: env("DATABASE_URL"),
    directUrl: env("DIRECT_URL"),
  },
});

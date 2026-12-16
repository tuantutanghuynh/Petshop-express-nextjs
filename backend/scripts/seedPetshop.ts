// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 8/8] Xem: docs/REBUILD_INDEX.md
// Script nạp danh mục và sản phẩm mẫu cho môi trường local (`npm run db:seed:petshop`).

import { assertLocalDatabase } from './localDbGuard';

// Kiểm tra assertLocalDatabase chạy TRƯỚC khi import Prisma để từ chối mọi DATABASE_URL
// không phải local ngay từ đầu, trước khi mở bất kỳ kết nối nào tới database.
async function main(): Promise<void> {
  await import('dotenv/config');
  assertLocalDatabase(process.env.DATABASE_URL);

  const { default: prisma } = await import('../services/prisma');
  const { seedPetshopCatalog } = await import('./petshopCatalog');

  try {
    const { created, skipped } = await seedPetshopCatalog(prisma);
    console.log(
      `Petshop demo catalogue: ${created} products created, ${skipped} already present.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

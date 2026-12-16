// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Script chạy một lần cho database LOCAL đã seed trước khi có cây danh mục
// (`npm run db:migrate-demo-categories`): dựng cây danh mục, gắn thuộc tính demo, chuyển
// sản phẩm demo sang các danh mục lá và xóa 4 danh mục phẳng cũ khi đã trống.

import { assertLocalDatabase } from './localDbGuard';

// Điểm vào chính: luôn chạy chốt chặn kiểm tra DB local trước khi import Prisma.
async function main(): Promise<void> {
  await import('dotenv/config');
  assertLocalDatabase(process.env.DATABASE_URL);

  const { default: prisma } = await import('../services/prisma');
  const { applyCategoryTree } = await import('./categoryTree');
  const { attachDemoAttributes, moveDemoProducts, removeOldDemoCategories } = await import(
    './petshopCatalog'
  );

  try {
    // Bước 1: đồng bộ cây danh mục mới và bổ sung thuộc tính cho dữ liệu demo.
    await applyCategoryTree(prisma);
    await attachDemoAttributes(prisma);

    // Bước 2: di chuyển sản phẩm demo về danh mục lá và dọn dẹp các danh mục cũ đã trống.
    const moved = await moveDemoProducts(prisma);
    const removed = await removeOldDemoCategories(prisma);

    console.log(
      `Moved ${moved} demo products; removed categories: ${removed.join(', ') || 'none'}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

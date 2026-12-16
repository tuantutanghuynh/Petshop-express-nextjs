// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Script xem trước hoặc áp dụng cây danh mục chuẩn từ scripts/categoryTree.ts.
// Chạy `npm run seed:category-tree` để dry run, thêm `-- --apply` để ghi vào DB.
// An toàn trên mọi môi trường (kể cả production) vì chỉ tạo hoặc cập nhật theo slug,
// không xoá danh mục và không đụng tới dữ liệu sản phẩm.

async function main(): Promise<void> {
  await import('dotenv/config');

  const apply = process.argv.includes('--apply');
  const { default: prisma } = await import('../services/prisma');
  const { applyCategoryTree, readCategoryTreePlan } = await import('./categoryTree');

  try {
    const plan = apply
      ? await applyCategoryTree(prisma)
      : await readCategoryTreePlan(prisma);

    for (const step of plan) {
      if (step.action !== 'keep') {
        console.log(
          `${step.action.padEnd(6)} ${step.category.parentSlug} › ${step.category.slug} (${step.category.name})`,
        );
      }
    }

    const count = (action: string) => plan.filter((s) => s.action === action).length;
    console.log(
      `${apply ? 'Applied' : 'Dry run'}: ${count('create')} create, ${count('update')} update, ${count('keep')} unchanged.${apply ? '' : ' Re-run with --apply to write.'}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

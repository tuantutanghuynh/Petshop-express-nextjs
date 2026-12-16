// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 2/7] Xem: docs/REBUILD_INDEX.md
// Service mở rộng bộ lọc categorySlug sang toàn bộ nhánh con của danh mục đó.

import prisma from './prisma';
import ApiError from '../utils/ApiError';
import { categorySubtreeIds } from '../utils/categoryTree';

// Trả về danh sách ID gồm chính danh mục ứng với `slug` và mọi tầng con bên dưới.
// Dùng cho danh sách sản phẩm, bài viết và thư viện ảnh (ví dụ lọc "Chó" sẽ gồm cả "Hạt cho chó",
// lọc gốc brand sẽ lấy toàn bộ shop). Đọc cả cây nhỏ trong 1 truy vấn rồi tìm trong bộ nhớ —
// cùng cách đánh đổi như resolveBrand: một round-trip duy nhất, không dùng cache.
export async function categoryScopeIds(slug: string): Promise<string[]> {
  const all = await prisma.category.findMany({
    select: { id: true, slug: true, parentId: true },
  });
  const category = all.find((c) => c.slug === slug);

  if (!category) {
    throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục');
  }

  return categorySubtreeIds(all, category.id);
}

// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 4/7] Xem: docs/REBUILD_INDEX.md
// Service quản trị cây danh mục trong phạm vi một storefront (spec 2026-10-20 admin categories).
// `shopIds` là req.brand.categoryIds: phần tử đầu là danh mục gốc của brand, theo sau là
// toàn bộ danh mục con. Danh mục gốc và dữ liệu của storefront khác đều trả 404 để admin
// không thể dò biết sự tồn tại của chúng.

import type { Category, Prisma } from '@prisma/client';
import prisma from './prisma';
import ApiError from '../utils/ApiError';
import {
  MAX_CATEGORY_DEPTH,
  categoryDepth,
  categorySubtreeIds,
  sameMembers,
  subtreeHeight,
  type Link,
} from '../utils/categoryTree';

type Scope = { shopIds: string[] };
type Tx = Prisma.TransactionClient;
type Fields = {
  name?: string;
  slug?: string;
  description?: string | null;
  parentId?: string;
};

const notFound = () => new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục');
const tooDeep = () =>
  new ApiError(
    409,
    'CATEGORY_TOO_DEEP',
    `Danh mục chỉ được sâu tối đa ${MAX_CATEGORY_DEPTH} tầng`,
  );
const rootOf = (s: Scope) => s.shopIds[0];

// Thực thi một thay đổi trên cây danh mục trong transaction có khoá tuần tự.
// Khoá FOR NO KEY UPDATE trên dòng gốc của shop buộc các thao tác sửa cây chờ nhau và đọc lại
// trạng thái mới nhất sau khi có khoá; tránh race condition kiểu "chuyển A vào B" và "B vào A"
// cùng lúc đều vượt qua kiểm tra vòng lặp rồi tách khỏi cây. Dùng NO KEY UPDATE để không làm
// chậm các sản phẩm hoặc bài viết chỉ tham chiếu tới danh mục gốc.
async function changeTree<T>(
  s: Scope,
  change: (tx: Tx, all: Link[], shop: Scope) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Category" WHERE "id" = ${rootOf(s)} FOR NO KEY UPDATE`;
    const all = await tx.category.findMany({ select: { id: true, parentId: true } });
    return change(tx, all, { shopIds: categorySubtreeIds(all, rootOf(s)) });
  });
}

// Chặn chỉnh sửa hoặc xoá danh mục gốc của shop và mọi danh mục ngoài phạm vi shop.
function assertEditable(s: Scope, id: string) {
  if (id === rootOf(s) || !s.shopIds.includes(id)) {
    throw notFound();
  }
}

// Kiểm tra slug chưa bị chiếm bởi danh mục khác hoặc đang là URL redirect cũ của danh mục khác.
async function assertSlugFree(tx: Tx, slug: string, ownId?: string) {
  const used = await tx.category.findUnique({ where: { slug }, select: { id: true } });
  const redirect = await tx.categorySlugRedirect.findUnique({
    where: { oldSlug: slug },
    select: { categoryId: true },
  });

  if ((used && used.id !== ownId) || (redirect && redirect.categoryId !== ownId)) {
    throw new ApiError(
      409,
      'SLUG_TAKEN',
      'Slug này đang được dùng (hoặc là URL cũ của danh mục khác)',
    );
  }
}

// Tính thứ tự sắp xếp kế tiếp cho một danh mục con mới dưới parentId.
async function nextSortOrder(tx: Tx, parentId: string): Promise<number> {
  const last = await tx.category.aggregate({
    where: { parentId },
    _max: { sortOrder: true },
  });
  return (last._max.sortOrder ?? -1) + 1;
}

// Liệt kê toàn bộ danh mục trong shop kèm số lượng dữ liệu trực thuộc.
// Schema không có relation `children` (chỉ có parentId) nên số danh mục con được đếm
// trực tiếp từ danh sách đã truy vấn vì danh sách chứa trọn vẹn cả cây của shop.
export async function listShopCategories(s: Scope) {
  const rows = await prisma.category.findMany({
    where: { id: { in: s.shopIds } },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: {
      _count: { select: { products: true, blogPosts: true, galleryItems: true } },
    },
  });

  return rows.map((r) => ({
    ...r,
    _count: {
      ...r._count,
      children: rows.filter((c) => c.parentId === r.id).length,
    },
  }));
}

// Tạo danh mục mới trong shop sau khi kiểm tra cha hợp lệ, độ sâu tối đa và tính duy nhất của slug.
export async function createShopCategory(
  s: Scope,
  f: Required<Pick<Fields, 'name' | 'slug' | 'parentId'>> & Pick<Fields, 'description'>,
): Promise<Category> {
  return changeTree(s, async (tx, all, shop) => {
    if (!shop.shopIds.includes(f.parentId)) {
      throw notFound();
    }
    if (categoryDepth(all, f.parentId, rootOf(s)) + 1 > MAX_CATEGORY_DEPTH) {
      throw tooDeep();
    }
    await assertSlugFree(tx, f.slug);

    return tx.category.create({
      data: {
        name: f.name,
        slug: f.slug,
        description: f.description || null,
        parentId: f.parentId,
        sortOrder: await nextSortOrder(tx, f.parentId),
      },
    });
  });
}

// Cập nhật thông tin, vị trí cha hoặc slug của danh mục; tự động lưu redirect khi đổi slug.
export async function updateShopCategory(
  s: Scope,
  id: string,
  f: Fields,
): Promise<Category> {
  return changeTree(s, async (tx, all, shop) => {
    assertEditable(shop, id);

    const current = await tx.category.findUniqueOrThrow({ where: { id } });
    const data: {
      name?: string;
      description?: string | null;
      parentId?: string;
      sortOrder?: number;
      slug?: string;
    } = {};

    if (f.name !== undefined) {
      data.name = f.name;
    }
    if (f.description !== undefined) {
      data.description = f.description || null;
    }

    // Khi đổi danh mục cha: kiểm tra không tạo vòng lặp và tổng chiều sâu không vượt ngưỡng.
    if (f.parentId !== undefined && f.parentId !== current.parentId) {
      if (!shop.shopIds.includes(f.parentId)) {
        throw notFound();
      }
      if (categorySubtreeIds(all, id).includes(f.parentId)) {
        throw new ApiError(
          409,
          'CATEGORY_CYCLE',
          'Không thể chuyển danh mục vào chính nó hoặc danh mục con của nó',
        );
      }
      if (
        categoryDepth(all, f.parentId, rootOf(s)) + 1 + subtreeHeight(all, id) >
        MAX_CATEGORY_DEPTH
      ) {
        throw tooDeep();
      }
      data.parentId = f.parentId;
      data.sortOrder = await nextSortOrder(tx, f.parentId);
    }

    if (f.slug !== undefined && f.slug !== current.slug) {
      await assertSlugFree(tx, f.slug, id);
      // Giữ slug cũ làm bản ghi redirect; đồng thời xoá redirect cũ nếu danh mục quay lại
      // dùng chính slug trước đây của nó.
      await tx.categorySlugRedirect.deleteMany({
        where: { oldSlug: f.slug, categoryId: id },
      });
      await tx.categorySlugRedirect.create({
        data: { oldSlug: current.slug, categoryId: id },
      });
      data.slug = f.slug;
    }

    return tx.category.update({ where: { id }, data });
  });
}

// Xoá danh mục khi đã trống hoàn toàn (không có danh mục con, sản phẩm, bài viết hay ảnh).
export async function deleteShopCategory(s: Scope, id: string): Promise<void> {
  await changeTree(s, async (tx, all, shop) => {
    assertEditable(shop, id);

    // Khoá FOR UPDATE trên dòng danh mục trước khi đếm để chặn sản phẩm/bài viết mới
    // kịp gắn vào danh mục này trong khoảng giữa bước đếm và bước xoá.
    await tx.$queryRaw`SELECT 1 FROM "Category" WHERE "id" = ${id} FOR UPDATE`;

    const { _count } = await tx.category.findUniqueOrThrow({
      where: { id },
      select: {
        _count: { select: { products: true, blogPosts: true, galleryItems: true } },
      },
    });
    const c = { children: all.filter((x) => x.parentId === id).length, ..._count };

    if (c.children + c.products + c.blogPosts + c.galleryItems > 0) {
      throw new ApiError(409, 'CATEGORY_NOT_EMPTY', 'Danh mục còn dữ liệu, chưa xoá được', c);
    }

    await tx.categoryAttribute.deleteMany({ where: { categoryId: id } });
    // Các bản ghi slug redirect đi kèm sẽ tự động xoá theo (onDelete: Cascade).
    await tx.category.delete({ where: { id } });
  });
}

// Cập nhật lại thứ tự hiển thị (sortOrder) cho toàn bộ danh mục con trực tiếp của parentId.
export async function reorderShopCategories(
  s: Scope,
  parentId: string,
  ids: string[],
): Promise<void> {
  await changeTree(s, async (tx, all, shop) => {
    if (!shop.shopIds.includes(parentId)) {
      throw notFound();
    }
    if (
      !sameMembers(
        ids,
        all.filter((c) => c.parentId === parentId).map((c) => c.id),
      )
    ) {
      throw new ApiError(
        422,
        'REORDER_MISMATCH',
        'Danh sách sắp xếp không khớp các danh mục cùng cấp — tải lại trang rồi thử lại',
      );
    }

    for (const [index, id] of ids.entries())
      await tx.category.update({ where: { id }, data: { sortOrder: index } });
  });
}

// Tra cứu slug hiện tại tương ứng với một slug cũ đã được đổi tên.
export async function resolveCategorySlug(oldSlug: string): Promise<string> {
  const row = await prisma.categorySlugRedirect.findUnique({
    where: { oldSlug },
    select: { category: { select: { slug: true } } },
  });
  if (!row) {
    throw notFound();
  }
  return row.category.slug;
}

import type { Category, Prisma } from '@prisma/client';
import prisma from './prisma';
import ApiError from '../utils/ApiError';
import { MAX_CATEGORY_DEPTH, categoryDepth, categorySubtreeIds, sameMembers, subtreeHeight, type Link } from '../utils/categoryTree';

// Category administration within one storefront (spec 2026-10-20 admin categories). `shopIds` is
// req.brand.categoryIds: the brand root first, then every category below it. The root itself and
// other storefronts' rows answer 404, so the admin cannot even learn they exist.
type Scope = { shopIds: string[] };
type Tx = Prisma.TransactionClient;
type Fields = { name?: string; slug?: string; description?: string | null; parentId?: string };

const notFound = () => new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục');
const tooDeep = () => new ApiError(409, 'CATEGORY_TOO_DEEP', `Danh mục chỉ được sâu tối đa ${MAX_CATEGORY_DEPTH} tầng`);
const rootOf = (s: Scope) => s.shopIds[0];

// Runs one change to the tree. The lock on the shop's root row makes such changes wait for each
// other, and the tree is read again after the lock, so each one is checked against what the previous
// one left behind. Without it "A under B" and "B under A" at the same moment both passed the loop
// check and cut the pair off from the tree. NO KEY UPDATE: products and posts that only reference
// the root are not held up.
async function changeTree<T>(s: Scope, change: (tx: Tx, all: Link[], shop: Scope) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Category" WHERE "id" = ${rootOf(s)} FOR NO KEY UPDATE`;
    const all = await tx.category.findMany({ select: { id: true, parentId: true } });
    return change(tx, all, { shopIds: categorySubtreeIds(all, rootOf(s)) });
  });
}

function assertEditable(s: Scope, id: string) {
  if (id === rootOf(s) || !s.shopIds.includes(id)) throw notFound();
}

async function assertSlugFree(tx: Tx, slug: string, ownId?: string) {
  const used = await tx.category.findUnique({ where: { slug }, select: { id: true } });
  const redirect = await tx.categorySlugRedirect.findUnique({ where: { oldSlug: slug }, select: { categoryId: true } });
  if ((used && used.id !== ownId) || (redirect && redirect.categoryId !== ownId)) {
    throw new ApiError(409, 'SLUG_TAKEN', 'Slug này đang được dùng (hoặc là URL cũ của danh mục khác)');
  }
}

async function nextSortOrder(tx: Tx, parentId: string): Promise<number> {
  const last = await tx.category.aggregate({ where: { parentId }, _max: { sortOrder: true } });
  return (last._max.sortOrder ?? -1) + 1;
}

// Category has no `children` relation in the schema (only parentId), so the child count is taken
// from the listed rows themselves — the list is the whole shop tree.
export async function listShopCategories(s: Scope) {
  const rows = await prisma.category.findMany({
    where: { id: { in: s.shopIds } },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { products: true, blogPosts: true, galleryItems: true } } },
  });
  return rows.map((r) => ({ ...r, _count: { ...r._count, children: rows.filter((c) => c.parentId === r.id).length } }));
}

export async function createShopCategory(s: Scope, f: Required<Pick<Fields, 'name' | 'slug' | 'parentId'>> & Pick<Fields, 'description'>): Promise<Category> {
  return changeTree(s, async (tx, all, shop) => {
    if (!shop.shopIds.includes(f.parentId)) throw notFound();
    if (categoryDepth(all, f.parentId, rootOf(s)) + 1 > MAX_CATEGORY_DEPTH) throw tooDeep();
    await assertSlugFree(tx, f.slug);
    return tx.category.create({
      data: { name: f.name, slug: f.slug, description: f.description || null, parentId: f.parentId, sortOrder: await nextSortOrder(tx, f.parentId) },
    });
  });
}

export async function updateShopCategory(s: Scope, id: string, f: Fields): Promise<Category> {
  return changeTree(s, async (tx, all, shop) => {
    assertEditable(shop, id);
    const current = await tx.category.findUniqueOrThrow({ where: { id } });
    const data: { name?: string; description?: string | null; parentId?: string; sortOrder?: number; slug?: string } = {};
    if (f.name !== undefined) data.name = f.name;
    if (f.description !== undefined) data.description = f.description || null;

    if (f.parentId !== undefined && f.parentId !== current.parentId) {
      if (!shop.shopIds.includes(f.parentId)) throw notFound();
      if (categorySubtreeIds(all, id).includes(f.parentId)) {
        throw new ApiError(409, 'CATEGORY_CYCLE', 'Không thể chuyển danh mục vào chính nó hoặc danh mục con của nó');
      }
      if (categoryDepth(all, f.parentId, rootOf(s)) + 1 + subtreeHeight(all, id) > MAX_CATEGORY_DEPTH) throw tooDeep();
      data.parentId = f.parentId;
      data.sortOrder = await nextSortOrder(tx, f.parentId);
    }

    if (f.slug !== undefined && f.slug !== current.slug) {
      await assertSlugFree(tx, f.slug, id);
      // The old slug is kept as a redirect, and a redirect that pointed this category's former slug
      // back at it is dropped when the owner returns to that slug.
      await tx.categorySlugRedirect.deleteMany({ where: { oldSlug: f.slug, categoryId: id } });
      await tx.categorySlugRedirect.create({ data: { oldSlug: current.slug, categoryId: id } });
      data.slug = f.slug;
    }
    return tx.category.update({ where: { id }, data });
  });
}

export async function deleteShopCategory(s: Scope, id: string): Promise<void> {
  await changeTree(s, async (tx, all, shop) => {
    assertEditable(shop, id);
    // Locked before counting: a product or post being filed here right now waits, then finds the
    // category gone, instead of slipping in between the count and the delete.
    await tx.$queryRaw`SELECT 1 FROM "Category" WHERE "id" = ${id} FOR UPDATE`;
    const { _count } = await tx.category.findUniqueOrThrow({ where: { id }, select: { _count: { select: { products: true, blogPosts: true, galleryItems: true } } } });
    const c = { children: all.filter((x) => x.parentId === id).length, ..._count };
    if (c.children + c.products + c.blogPosts + c.galleryItems > 0) {
      throw new ApiError(409, 'CATEGORY_NOT_EMPTY', 'Danh mục còn dữ liệu, chưa xoá được', c);
    }
    await tx.categoryAttribute.deleteMany({ where: { categoryId: id } });
    await tx.category.delete({ where: { id } }); // slug redirects go with it (onDelete: Cascade)
  });
}

export async function reorderShopCategories(s: Scope, parentId: string, ids: string[]): Promise<void> {
  await changeTree(s, async (tx, all, shop) => {
    if (!shop.shopIds.includes(parentId)) throw notFound();
    if (!sameMembers(ids, all.filter((c) => c.parentId === parentId).map((c) => c.id))) {
      throw new ApiError(422, 'REORDER_MISMATCH', 'Danh sách sắp xếp không khớp các danh mục cùng cấp — tải lại trang rồi thử lại');
    }
    for (const [index, id] of ids.entries()) await tx.category.update({ where: { id }, data: { sortOrder: index } });
  });
}

export async function resolveCategorySlug(oldSlug: string): Promise<string> {
  const row = await prisma.categorySlugRedirect.findUnique({ where: { oldSlug }, select: { category: { select: { slug: true } } } });
  if (!row) throw notFound();
  return row.category.slug;
}

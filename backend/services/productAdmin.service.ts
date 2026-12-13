import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import ApiError from '../utils/ApiError';
import { PRODUCT_STATUS } from '../constants/product';
import { sameMembers } from '../utils/categoryTree';
import { inLockOrder } from '../utils/orderItems';
import { toSearchText } from '../utils/searchText';
import { lockProduct, refreshMinPrice } from './catalog.service';
import { recordOpening } from './inventory.service';

// Shop-scoped access to products for the admin (spec 2026-11-04 admin products). The scope is the
// id list resolveBrand puts on req.brand: the brand root and every category under it. A product
// belongs to the shop when its category is in that list; anything else answers 404, so an admin of
// one storefront cannot even learn that another storefront's rows exist.
export type Scope = { shopIds: string[] };

const productNotFound = () => new ApiError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm');

export function assertCategoryInShop(s: Scope, categoryId: string): void {
  if (!s.shopIds.includes(categoryId)) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục');
}

export async function productInShop(s: Scope, id: string, db: Prisma.TransactionClient = prisma) {
  const product = await db.product.findUnique({ where: { id } });
  if (!product || !s.shopIds.includes(product.categoryId)) throw productNotFound();
  return product;
}

// The owner's category is read in a separate select so the returned row is the plain variant.
export async function variantInShop(s: Scope, variantId: string) {
  const owner = await prisma.productVariant.findUnique({ where: { id: variantId }, select: { product: { select: { categoryId: true } } } });
  if (!owner || !s.shopIds.includes(owner.product.categoryId)) throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể');
  return prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
}

export async function imageInShop(s: Scope, imageId: string) {
  const owner = await prisma.productImage.findUnique({ where: { id: imageId }, select: { product: { select: { categoryId: true } } } });
  if (!owner || !s.shopIds.includes(owner.product.categoryId)) throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Không tìm thấy ảnh');
  return prisma.productImage.findUniqueOrThrow({ where: { id: imageId } });
}

// A slug is free when no other product uses it now and it is not another product's former slug
// (that URL still redirects there).
export async function assertProductSlugFree(slug: string, ownId?: string, db: Prisma.TransactionClient = prisma): Promise<void> {
  const [used, redirect] = await Promise.all([
    db.product.findUnique({ where: { slug }, select: { id: true } }),
    db.productSlugRedirect.findUnique({ where: { oldSlug: slug }, select: { productId: true } }),
  ]);
  if ((used && used.id !== ownId) || (redirect && redirect.productId !== ownId)) {
    throw new ApiError(409, 'SLUG_TAKEN', 'Slug này đang được dùng (hoặc là URL cũ của sản phẩm khác)');
  }
}

// Inside the caller's transaction, before the product row gets newSlug: keep the current slug as a
// redirect, and drop the redirect that pointed newSlug back here when the owner returns to it.
export async function changeProductSlug(tx: Prisma.TransactionClient, product: { id: string; slug: string }, newSlug: string): Promise<void> {
  await tx.productSlugRedirect.deleteMany({ where: { oldSlug: newSlug, productId: product.id } });
  await tx.productSlugRedirect.create({ data: { oldSlug: product.slug, productId: product.id } });
}

// ---- Writes shared by the single endpoints and the whole-form save -------------------------------

type Tx = Prisma.TransactionClient;
export type ProductFields = {
  categoryId?: string; name?: string; slug?: string; description?: string | null; brand?: string | null; status?: string; attributes?: Prisma.InputJsonValue;
};
export type VariantPatch = { price?: number; compareAtPrice?: number | null; label?: string };
export type NewVariant = VariantPatch & { sku: string; stockQuantity?: number };
// One row of the admin form: with an id it changes that variant, without one it is a new variant.
export type VariantRow = VariantPatch & { id?: string; sku?: string; stockQuantity?: number };

// Only the fields sent are written: an undefined one would otherwise blank what is stored. Choosing a
// new slug keeps the old one for the 308 (ADR-018). The product must be locked: the slug is read here,
// under the lock, because one read earlier may have been replaced by another save in between.
async function writeProductFields(tx: Tx, s: Scope, id: string, f: ProductFields): Promise<void> {
  const existing = await productInShop(s, id, tx);
  await assertProductFields(tx, s, existing, f);
  const data: Prisma.ProductUpdateInput = {};
  if (f.categoryId) data.category = { connect: { id: f.categoryId } };
  if (f.name !== undefined) {
    data.name = f.name;
    data.searchName = toSearchText(f.name);
  }
  if (f.slug !== undefined && f.slug !== existing.slug) {
    await changeProductSlug(tx, existing, f.slug);
    data.slug = f.slug;
  }
  if (f.description !== undefined) data.description = f.description;
  if (f.brand !== undefined) data.brand = f.brand;
  if (f.status !== undefined) data.status = f.status;
  if (f.attributes !== undefined) data.attributes = f.attributes;
  await tx.product.update({ where: { id: existing.id }, data });
}

// The slug check is skipped when the slug is the product's own, or saving it untouched would collide
// with itself.
async function assertProductFields(tx: Tx, s: Scope, existing: { id: string; slug: string; categoryId: string }, f: ProductFields): Promise<void> {
  if (f.slug !== undefined && f.slug !== existing.slug) await assertProductSlugFree(f.slug, existing.id, tx);
  if (f.categoryId && f.categoryId !== existing.categoryId) assertCategoryInShop(s, f.categoryId);
}

const SAVED_PRODUCT = {
  category: true,
  images: { orderBy: { position: 'asc' } },
  variants: { orderBy: { price: 'asc' } },
} satisfies Prisma.ProductInclude;

export async function updateProduct(s: Scope, id: string, f: ProductFields) {
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    await writeProductFields(tx, s, id, f);
    return tx.product.findUniqueOrThrow({ where: { id }, include: SAVED_PRODUCT });
  });
}

// Price and label of one variant. The product must be locked; the caller refreshes minPrice.
export async function patchVariant(tx: Tx, variantId: string, f: VariantPatch) {
  const data: Prisma.ProductVariantUpdateInput = {};
  if (f.price !== undefined) data.price = f.price;
  if (f.compareAtPrice !== undefined) data.compareAtPrice = f.compareAtPrice;
  if (f.label !== undefined) {
    const { variantAttributes } = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { variantAttributes: true } });
    data.variantAttributes = { ...(variantAttributes as Prisma.JsonObject | null), label: f.label };
  }
  return tx.productVariant.update({ where: { id: variantId }, data });
}

// A new variant with its opening stock. Same conditions as patchVariant.
export async function insertVariant(tx: Tx, productId: string, v: NewVariant, userId: string | null) {
  const taken = await tx.productVariant.findUnique({ where: { sku: v.sku }, select: { id: true } });
  if (taken) throw new ApiError(409, 'SKU_TAKEN', `SKU đã tồn tại: ${v.sku}`);
  const created = await tx.productVariant.create({
    data: {
      productId,
      sku: v.sku,
      price: v.price || 0,
      compareAtPrice: v.compareAtPrice || null,
      stockQuantity: v.stockQuantity || 0,
      variantAttributes: v.label ? { label: v.label } : {},
      variantKey: v.sku, // the SKU satisfies the unique index on (productId, variantKey)
    },
  });
  await recordOpening(tx, created.id, userId);
  return created;
}

// Saves the whole admin form: fields, changed variants, new variants. All or nothing — separate
// requests left a half-saved product behind when the third of five failed, and pressing "Lưu" again
// then tripped over the variants the first attempt had already created.
export async function saveProductForm(s: Scope, id: string, f: ProductFields, rows: VariantRow[], userId: string | null) {
  const newRows = rows.filter((r) => !r.id);
  if (new Set(newRows.map((r) => r.sku)).size !== newRows.length) throw new ApiError(422, 'DUPLICATE_SKU', 'Các biến thể không được trùng SKU');
  // Saved variants in the order checkout takes them (utils/orderItems.ts): in the order of the form, a
  // save and an order for the same two variants could each hold what the other waits for.
  const savedRows = inLockOrder(rows.flatMap((r) => (r.id ? [{ ...r, variantId: r.id }] : [])));

  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    await writeProductFields(tx, s, id, f);
    const own = new Set((await tx.productVariant.findMany({ where: { productId: id }, select: { id: true } })).map((v) => v.id));
    for (const row of savedRows) {
      if (!own.has(row.variantId)) throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể, có thể vừa bị xoá. Hãy tải lại trang.');
      await patchVariant(tx, row.variantId, row);
    }
    for (const row of newRows) await insertVariant(tx, id, { ...row, sku: row.sku ?? '' }, userId);
    await refreshMinPrice(tx, id);
    return tx.product.findUniqueOrThrow({ where: { id }, include: SAVED_PRODUCT });
  }, { timeout: 15_000 });
}

// The order of all photos at once, cover first. A list that is not exactly this product's photos
// (someone added or removed one meanwhile) is refused rather than half applied.
export async function reorderImages(s: Scope, id: string, ids: string[]): Promise<void> {
  await productInShop(s, id);
  await prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    const images = await tx.productImage.findMany({ where: { productId: id }, select: { id: true } });
    if (!sameMembers(ids, images.map((i) => i.id))) {
      throw new ApiError(422, 'REORDER_MISMATCH', 'Danh sách ảnh vừa thay đổi — tải lại trang rồi thử lại');
    }
    for (const [position, imageId] of ids.entries()) await tx.productImage.update({ where: { id: imageId }, data: { position } });
  });
}

// Inside the caller's transaction, after lockProduct: refuses while any of these variants holds units
// for an order awaiting its transfer. Deleting one would empty that order line, and the payment could
// still be confirmed for goods that no longer exist. The rows stay locked, so no new hold can appear
// before the delete.
export async function assertNothingHeld(tx: Tx, where: { productId: string; variantId?: string }): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string; reservedQuantity: number }[]>`
    SELECT "id", "reservedQuantity" FROM "ProductVariant" WHERE "productId" = ${where.productId} ORDER BY "id" FOR UPDATE`;
  if (rows.some((r) => r.reservedQuantity > 0 && (!where.variantId || r.id === where.variantId))) {
    throw new ApiError(409, 'VARIANT_HAS_PENDING_ORDERS', 'Đang có đơn chờ chuyển khoản giữ hàng này. Hãy xác nhận hoặc huỷ đơn trước, hoặc chuyển sản phẩm sang Lưu trữ.');
  }
}

export async function getShopProduct(s: Scope, id: string) {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: { include: { attributes: { orderBy: { attributeLabel: 'asc' } } } },
      images: { orderBy: { position: 'asc' } },
      variants: { orderBy: { price: 'asc' } },
    },
  });
  if (!product || !s.shopIds.includes(product.categoryId)) throw productNotFound();
  return product;
}

// Public: the current slug behind a former one, only for a product on sale (a draft must not be
// discoverable through its old URL).
export async function resolveProductSlug(oldSlug: string): Promise<string> {
  const row = await prisma.productSlugRedirect.findUnique({ where: { oldSlug }, select: { product: { select: { slug: true, status: true } } } });
  if (!row || row.product.status !== PRODUCT_STATUS.ACTIVE) throw productNotFound();
  return row.product.slug;
}

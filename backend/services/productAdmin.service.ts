// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 5/8] Xem: docs/REBUILD_INDEX.md
// Dịch vụ quản trị sản phẩm theo phạm vi cửa hàng (spec 2026-11-04 admin products).
// `Scope.shopIds` là tập ID danh mục của brand do `resolveBrand` gắn vào `req.brand`; sản phẩm
// không thuộc danh sách này đều trả về 404 để admin cửa hàng này không phát hiện dữ liệu cửa hàng khác.

import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import ApiError from '../utils/ApiError';
import { PRODUCT_STATUS } from '../constants/product';
import { sameMembers } from '../utils/categoryTree';
import { inLockOrder } from '../utils/orderItems';
import { toSearchText } from '../utils/searchText';
import { lockProduct, refreshMinPrice } from './catalog.service';
import { recordOpening } from './inventory.service';

export type Scope = { shopIds: string[] };

const productNotFound = () =>
  new ApiError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm');

// Kiểm tra danh mục có nằm trong phạm vi cửa hàng hiện tại hay không.
export function assertCategoryInShop(s: Scope, categoryId: string): void {
  if (!s.shopIds.includes(categoryId)) {
    throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục');
  }
}

// Tìm sản phẩm theo ID và đảm bảo sản phẩm thuộc cửa hàng hiện tại.
export async function productInShop(
  s: Scope,
  id: string,
  db: Prisma.TransactionClient = prisma,
) {
  const product = await db.product.findUnique({ where: { id } });
  if (!product || !s.shopIds.includes(product.categoryId)) {
    throw productNotFound();
  }
  return product;
}

// Tìm biến thể thuộc cửa hàng hiện tại (đọc riêng categoryId của sản phẩm cha để trả về đúng
// bản ghi biến thể thuần).
export async function variantInShop(s: Scope, variantId: string) {
  const owner = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: { product: { select: { categoryId: true } } },
  });
  if (!owner || !s.shopIds.includes(owner.product.categoryId)) {
    throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể');
  }
  return prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
}

// Tìm ảnh sản phẩm thuộc cửa hàng hiện tại.
export async function imageInShop(s: Scope, imageId: string) {
  const owner = await prisma.productImage.findUnique({
    where: { id: imageId },
    select: { product: { select: { categoryId: true } } },
  });
  if (!owner || !s.shopIds.includes(owner.product.categoryId)) {
    throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Không tìm thấy ảnh');
  }
  return prisma.productImage.findUniqueOrThrow({ where: { id: imageId } });
}

// Kiểm tra slug chưa bị sản phẩm khác sử dụng và cũng không phải slug cũ đang redirect tới
// sản phẩm khác.
export async function assertProductSlugFree(
  slug: string,
  ownId?: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  const [used, redirect] = await Promise.all([
    db.product.findUnique({ where: { slug }, select: { id: true } }),
    db.productSlugRedirect.findUnique({
      where: { oldSlug: slug },
      select: { productId: true },
    }),
  ]);
  if ((used && used.id !== ownId) || (redirect && redirect.productId !== ownId)) {
    throw new ApiError(
      409,
      'SLUG_TAKEN',
      'Slug này đang được dùng (hoặc là URL cũ của sản phẩm khác)',
    );
  }
}

// Gọi trong transaction trước khi cập nhật slug mới cho sản phẩm: lưu slug cũ làm bản ghi
// redirect 308 và xoá redirect cũ nếu sản phẩm quay lại dùng slug trước đây của chính nó.
export async function changeProductSlug(
  tx: Prisma.TransactionClient,
  product: { id: string; slug: string },
  newSlug: string,
): Promise<void> {
  await tx.productSlugRedirect.deleteMany({
    where: { oldSlug: newSlug, productId: product.id },
  });
  await tx.productSlugRedirect.create({
    data: { oldSlug: product.slug, productId: product.id },
  });
}

// ---- Các hàm ghi dữ liệu dùng chung cho endpoint lẻ và lưu toàn bộ form ------------------------

type Tx = Prisma.TransactionClient;

export type ProductFields = {
  categoryId?: string;
  name?: string;
  slug?: string;
  description?: string | null;
  brand?: string | null;
  status?: string;
  attributes?: Prisma.InputJsonValue;
};

export type VariantPatch = {
  price?: number;
  compareAtPrice?: number | null;
  label?: string;
};

export type NewVariant = VariantPatch & {
  sku: string;
  stockQuantity?: number;
};

// Một dòng biến thể trên form admin: có `id` là cập nhật biến thể cũ, không có `id` là thêm mới.
export type VariantRow = VariantPatch & {
  id?: string;
  sku?: string;
  stockQuantity?: number;
};

// Cập nhật các trường thông tin chung của sản phẩm (chỉ ghi những trường có truyền lên). Đổi slug
// sẽ giữ lại slug cũ để redirect 308 (ADR-018). Phải gọi sau khi đã lock sản phẩm vì slug được đọc
// lại dưới lock để tránh bị ghi đè bởi một lần lưu khác diễn ra song song.
async function writeProductFields(
  tx: Tx,
  s: Scope,
  id: string,
  f: ProductFields,
): Promise<void> {
  const existing = await productInShop(s, id, tx);
  await assertProductFields(tx, s, existing, f);

  const data: Prisma.ProductUpdateInput = {};
  if (f.categoryId) {
    data.category = { connect: { id: f.categoryId } };
  }
  if (f.name !== undefined) {
    data.name = f.name;
    data.searchName = toSearchText(f.name);
  }
  if (f.slug !== undefined && f.slug !== existing.slug) {
    await changeProductSlug(tx, existing, f.slug);
    data.slug = f.slug;
  }
  if (f.description !== undefined) {
    data.description = f.description;
  }
  if (f.brand !== undefined) {
    data.brand = f.brand;
  }
  if (f.status !== undefined) {
    data.status = f.status;
  }
  if (f.attributes !== undefined) {
    data.attributes = f.attributes;
  }

  await tx.product.update({ where: { id: existing.id }, data });
}

// Kiểm tra tính hợp lệ của slug và danh mục mới (bỏ qua nếu giá trị không đổi để không tự báo trùng).
async function assertProductFields(
  tx: Tx,
  s: Scope,
  existing: { id: string; slug: string; categoryId: string },
  f: ProductFields,
): Promise<void> {
  if (f.slug !== undefined && f.slug !== existing.slug) {
    await assertProductSlugFree(f.slug, existing.id, tx);
  }
  if (f.categoryId && f.categoryId !== existing.categoryId) {
    assertCategoryInShop(s, f.categoryId);
  }
}

const SAVED_PRODUCT = {
  category: true,
  images: { orderBy: { position: 'asc' } },
  variants: { orderBy: { price: 'asc' } },
} satisfies Prisma.ProductInclude;

// Cập nhật thông tin chung của một sản phẩm trong transaction có khoá dòng sản phẩm.
export async function updateProduct(s: Scope, id: string, f: ProductFields) {
  return prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    await writeProductFields(tx, s, id, f);
    return tx.product.findUniqueOrThrow({ where: { id }, include: SAVED_PRODUCT });
  });
}

// Cập nhật giá và nhãn cho một biến thể. Yêu cầu sản phẩm đã được khoá; hàm gọi tự gọi refreshMinPrice.
export async function patchVariant(tx: Tx, variantId: string, f: VariantPatch) {
  const data: Prisma.ProductVariantUpdateInput = {};
  if (f.price !== undefined) {
    data.price = f.price;
  }
  if (f.compareAtPrice !== undefined) {
    data.compareAtPrice = f.compareAtPrice;
  }
  if (f.label !== undefined) {
    const { variantAttributes } = await tx.productVariant.findUniqueOrThrow({
      where: { id: variantId },
      select: { variantAttributes: true },
    });
    data.variantAttributes = {
      ...(variantAttributes as Prisma.JsonObject | null),
      label: f.label,
    };
  }
  return tx.productVariant.update({ where: { id: variantId }, data });
}

// Tạo biến thể mới kèm ghi nhận tồn kho đầu kỳ. Cùng điều kiện khoá sản phẩm như patchVariant.
export async function insertVariant(
  tx: Tx,
  productId: string,
  v: NewVariant,
  userId: string | null,
) {
  const taken = await tx.productVariant.findUnique({
    where: { sku: v.sku },
    select: { id: true },
  });
  if (taken) {
    throw new ApiError(409, 'SKU_TAKEN', `SKU đã tồn tại: ${v.sku}`);
  }

  const created = await tx.productVariant.create({
    data: {
      productId,
      sku: v.sku,
      price: v.price || 0,
      compareAtPrice: v.compareAtPrice || null,
      stockQuantity: v.stockQuantity || 0,
      variantAttributes: v.label ? { label: v.label } : {},
      // Dùng SKU làm variantKey để thoả mãn unique index trên (productId, variantKey).
      variantKey: v.sku,
    },
  });
  await recordOpening(tx, created.id, userId);
  return created;
}

// Lưu trọn bộ form sản phẩm (thông tin chung, sửa biến thể cũ, thêm biến thể mới) trong một
// transaction all-or-nothing để tránh trạng thái lưu dở dang khi một bước bị lỗi.
export async function saveProductForm(
  s: Scope,
  id: string,
  f: ProductFields,
  rows: VariantRow[],
  userId: string | null,
) {
  const newRows = rows.filter((r) => !r.id);
  if (new Set(newRows.map((r) => r.sku)).size !== newRows.length) {
    throw new ApiError(422, 'DUPLICATE_SKU', 'Các biến thể không được trùng SKU');
  }

  // Sắp xếp biến thể cũ theo đúng thứ tự khoá của luồng checkout (utils/orderItems.ts) để tránh
  // deadlock khi admin lưu sản phẩm cùng lúc với khách đặt cùng các biến thể đó.
  const savedRows = inLockOrder(
    rows.flatMap((r) => (r.id ? [{ ...r, variantId: r.id }] : [])),
  );

  return prisma.$transaction(
    async (tx) => {
      await lockProduct(tx, id);
      await writeProductFields(tx, s, id, f);

      const own = new Set(
        (
          await tx.productVariant.findMany({
            where: { productId: id },
            select: { id: true },
          })
        ).map((v) => v.id),
      );
      for (const row of savedRows) {
        if (!own.has(row.variantId)) {
          throw new ApiError(
            404,
            'VARIANT_NOT_FOUND',
            'Không tìm thấy biến thể, có thể vừa bị xoá. Hãy tải lại trang.',
          );
        }
        await patchVariant(tx, row.variantId, row);
      }
      for (const row of newRows)
        await insertVariant(tx, id, { ...row, sku: row.sku ?? '' }, userId);

      await refreshMinPrice(tx, id);
      return tx.product.findUniqueOrThrow({ where: { id }, include: SAVED_PRODUCT });
    },
    { timeout: 15_000 },
  );
}

// Sắp xếp lại toàn bộ ảnh sản phẩm (ảnh bìa đầu tiên). Từ chối nếu danh sách ID gửi lên không
// khớp chính xác tập ảnh hiện có (do có thao tác thêm/xoá ảnh xen giữa) để tránh cập nhật sai lệch.
export async function reorderImages(s: Scope, id: string, ids: string[]): Promise<void> {
  await productInShop(s, id);
  await prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    const images = await tx.productImage.findMany({
      where: { productId: id },
      select: { id: true },
    });
    if (!sameMembers(ids, images.map((i) => i.id))) {
      throw new ApiError(
        422,
        'REORDER_MISMATCH',
        'Danh sách ảnh vừa thay đổi — tải lại trang rồi thử lại',
      );
    }
    for (const [position, imageId] of ids.entries())
      await tx.productImage.update({ where: { id: imageId }, data: { position } });
  });
}

// Gọi trong transaction sau `lockProduct`: khoá FOR UPDATE các biến thể của sản phẩm và từ chối
// nếu có biến thể đang giữ hàng cho đơn chờ chuyển khoản (tránh xoá mất hàng khi thanh toán vẫn
// có thể được xác nhận; giữ khoá dòng giúp chặn mọi lượt giữ hàng mới phát sinh trước khi xoá).
export async function assertNothingHeld(
  tx: Tx,
  where: { productId: string; variantId?: string },
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string; reservedQuantity: number }[]>`
    SELECT "id", "reservedQuantity" FROM "ProductVariant" WHERE "productId" = ${where.productId} ORDER BY "id" FOR UPDATE`;
  if (
    rows.some(
      (r) => r.reservedQuantity > 0 && (!where.variantId || r.id === where.variantId),
    )
  ) {
    throw new ApiError(
      409,
      'VARIANT_HAS_PENDING_ORDERS',
      'Đang có đơn chờ chuyển khoản giữ hàng này. Hãy xác nhận hoặc huỷ đơn trước, hoặc chuyển sản phẩm sang Lưu trữ.',
    );
  }
}

// Lấy chi tiết sản phẩm cho màn hình quản trị kèm danh mục, thuộc tính, ảnh và biến thể.
export async function getShopProduct(s: Scope, id: string) {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: { include: { attributes: { orderBy: { attributeLabel: 'asc' } } } },
      images: { orderBy: { position: 'asc' } },
      variants: { orderBy: { price: 'asc' } },
    },
  });
  if (!product || !s.shopIds.includes(product.categoryId)) {
    throw productNotFound();
  }
  return product;
}

// API công khai: tra cứu slug hiện tại từ slug cũ, chỉ áp dụng cho sản phẩm đang bán (ACTIVE)
// để sản phẩm nháp hoặc lưu trữ không bị lộ qua URL cũ.
export async function resolveProductSlug(oldSlug: string): Promise<string> {
  const row = await prisma.productSlugRedirect.findUnique({
    where: { oldSlug },
    select: { product: { select: { slug: true, status: true } } },
  });
  if (!row || row.product.status !== PRODUCT_STATUS.ACTIVE) {
    throw productNotFound();
  }
  return row.product.slug;
}

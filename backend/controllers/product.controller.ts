// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 7/8] Xem: docs/REBUILD_INDEX.md
// Controller quản lý toàn bộ luồng đọc và ghi sản phẩm cho cả storefront công khai và trang quản trị.
// Mỗi sản phẩm gồm nhiều biến thể (giá, tồn kho) và được phân tách theo cây danh mục của từng shop.

import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { categoryScopeIds } from '../services/categoryScope.service';
import { parsePagination } from '../utils/pagination';
import { PRODUCT_STATUS } from '../constants/product';
import { STOCK_MOVEMENT_TYPE } from '../constants/inventory';
import { adjustStockByAdmin, recordOpening } from '../services/inventory.service';
import { lockProduct, refreshMinPrice } from '../services/catalog.service';
import {
  escapeLike,
  productOrderBy,
  toSearchText,
  type ProductSort,
} from '../utils/searchText';
import {
  assertCategoryInShop,
  assertNothingHeld,
  assertProductSlugFree,
  getShopProduct,
  imageInShop,
  insertVariant,
  patchVariant,
  productInShop,
  reorderImages,
  resolveProductSlug,
  saveProductForm,
  updateProduct,
  variantInShop,
  type VariantRow,
} from '../services/productAdmin.service';
import {
  adminRelated,
  publicRelated,
  setRelated,
} from '../services/productRelated.service';

// Lấy danh sách sản phẩm công khai (chỉ trạng thái active) có phân trang, tìm kiếm, lọc và sắp xếp.
// Giới hạn pageSize tối đa 50 và tự động mở rộng categorySlug sang toàn bộ danh mục con.
export const list = asyncHandler(async (req: Request, res: Response) => {
  const { categorySlug, q, sort, brand } = req.query;
  const { page, take, skip } = parsePagination(req.query, 12, 50);

  const where: Prisma.ProductWhereInput = { status: PRODUCT_STATUS.ACTIVE };

  // q và sort đã được route validate; tìm kiếm so sánh chuỗi không dấu và escape ký tự % / _ cho Prisma.
  if (typeof q === 'string') {
    where.searchName = { contains: escapeLike(toSearchText(q)) };
  }

  // Lọc theo thương hiệu từ mega menu (?brand=...), so sánh không phân biệt hoa thường.
  if (typeof brand === 'string') {
    where.brand = { equals: brand.trim(), mode: 'insensitive' };
  }

  if (categorySlug && typeof categorySlug === 'string') {
    where.categoryId = { in: await categoryScopeIds(categorySlug) };
  }

  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy: productOrderBy(
        (typeof sort === 'string' ? sort : '-createdAt') as ProductSort,
      ),
      include: {
        category: true,
        images: { orderBy: { position: 'asc' } },
        variants: { orderBy: { price: 'asc' } },
      },
      skip,
      take,
    }),
    prisma.product.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Lấy chi tiết một sản phẩm công khai theo slug kèm danh mục, ảnh và các biến thể (sắp theo giá tăng dần).
// Sản phẩm chưa active sẽ trả 404 thay vì 403 để tránh lộ thông tin sản phẩm chưa phát hành.
export const getBySlug = asyncHandler(async (req: Request, res: Response) => {
  const slug = req.params.slug as string;
  const product = await prisma.product.findUnique({
    where: { slug },
    include: {
      category: {
        include: {
          attributes: { orderBy: { attributeLabel: 'asc' } },
        },
      },
      images: { orderBy: { position: 'asc' } },
      variants: { orderBy: { price: 'asc' } },
    },
  });

  if (!product || product.status !== PRODUCT_STATUS.ACTIVE) {
    throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm');
  }

  // Bổ sung danh sách "Thường mua kèm" chỉ gồm các sản phẩm đang mở bán (ADR-026).
  sendSuccess(res, { ...product, related: await publicRelated(product.id) });
});

// Mọi route admin đều đi qua middleware resolveBrand nên req.brand.categoryIds là cây danh mục của shop;
// các hàm kiểm tra phạm vi trong productAdmin.service.ts sẽ trả 404 nếu tài nguyên nằm ngoài shop.
const scope = (req: Request) => ({ shopIds: req.brand?.categoryIds ?? [] });

// Lấy danh sách sản phẩm cho trang quản trị (bao gồm cả nháp và lưu trữ), hỗ trợ lọc và tìm kiếm.
// Luôn giới hạn theo cây danh mục của shop hiện tại để tránh lộ dữ liệu giữa các storefront.
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  const { status, categorySlug, search } = req.query;
  const { page, take, skip } = parsePagination(req.query, 20, 100);

  const shopIds = scope(req).shopIds;
  const where: Prisma.ProductWhereInput = {};

  if (status && typeof status === 'string') {
    where.status = status;
  }

  if (search && typeof search === 'string') {
    where.searchName = { contains: escapeLike(toSearchText(search)) };
  }

  // Luôn giới hạn trong shop hiện tại; nếu có categorySlug thì chỉ lấy phần giao với shopIds.
  where.categoryId = {
    in:
      categorySlug && typeof categorySlug === 'string'
        ? (await categoryScopeIds(categorySlug)).filter((id) => shopIds.includes(id))
        : shopIds,
  };

  const [items, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        category: true,
        images: { orderBy: { position: 'asc' } },
        variants: { orderBy: { price: 'asc' } },
      },
      skip,
      take,
    }),
    prisma.product.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Lấy chi tiết một sản phẩm thuộc shop (mọi trạng thái) kèm thông số danh mục và sản phẩm mua kèm cho form admin.
export const adminGet = asyncHandler(async (req: Request, res: Response) => {
  const product = await getShopProduct(scope(req), req.params.id as string);
  sendSuccess(res, { ...product, related: await adminRelated(product.id) });
});

// Thay thế danh sách sản phẩm "Thường mua kèm" của sản phẩm (ADR-026); định dạng mảng ids đã được validate ở route.
export const updateRelated = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(
    res,
    await setRelated(scope(req), req.params.id as string, req.body.ids as string[]),
  );
});

// API công khai: tra cứu slug hiện tại của sản phẩm đã đổi tên để storefront redirect 308 (ADR-018).
export const resolve = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, { slug: await resolveProductSlug(req.params.slug as string) });
});

// Tạo sản phẩm mới cùng toàn bộ biến thể và hình ảnh trong một transaction duy nhất (trả về 201).
// Kiểm tra trùng slug và SKU trước khi ghi để trả lỗi 409/422 rõ ràng thay vì lỗi constraint thô từ Prisma.
export const create = asyncHandler(async (req: Request, res: Response) => {
  const {
    categoryId,
    name,
    slug,
    description,
    brand,
    status,
    attributes,
    variants = [],
    images = [],
  } = req.body;

  // Kiểm tra danh mục thuộc shop, slug còn trống và SKU không bị trùng trong payload lẫn DB.
  assertCategoryInShop(scope(req), categoryId);
  await assertProductSlugFree(slug);

  const skus = variants.map((v: { sku: string }) => v.sku);
  if (new Set(skus).size !== skus.length) {
    throw new ApiError(422, 'DUPLICATE_SKU', 'Các biến thể không được trùng SKU');
  }

  const takenSku = await prisma.productVariant.findFirst({
    where: { sku: { in: skus } },
  });
  if (takenSku) {
    throw new ApiError(409, 'SKU_TAKEN', `SKU đã tồn tại: ${takenSku.sku}`);
  }

  // Ghi đồng bộ sản phẩm, biến thể (kèm bút toán tồn kho đầu kỳ) và ảnh trong cùng một transaction.
  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        categoryId,
        name,
        slug,
        description,
        brand,
        status: status || PRODUCT_STATUS.DRAFT,
        attributes: attributes ?? {},
        searchName: toSearchText(name),
      },
    });

    if (variants.length) {
      await tx.productVariant.createMany({
        data: variants.map((v: any) => ({
          productId: created.id,
          sku: v.sku,
          price: v.price,
          compareAtPrice: v.compareAtPrice ?? null,
          stockQuantity: v.stockQuantity ?? 0,
          variantAttributes: v.label ? { label: v.label } : (v.variantAttributes ?? {}),
          variantKey: v.variantKey || v.sku,
          imageUrl: v.imageUrl ?? null,
        })),
      });

      // Ghi bút toán tồn kho đầu kỳ cho từng biến thể vừa tạo và cập nhật lại giá thấp nhất (minPrice).
      const createdVariants = await tx.productVariant.findMany({
        where: { productId: created.id },
        select: { id: true },
      });
      for (const v of createdVariants) await recordOpening(tx, v.id, req.user?.id ?? null);
      await refreshMinPrice(tx, created.id);
    }

    if (images.length) {
      await tx.productImage.createMany({
        data: images.map((img: any, index: number) => ({
          productId: created.id,
          url: img.url,
          altText: img.altText ?? null,
          position: img.position ?? index,
        })),
      });
    }

    return tx.product.findUnique({
      where: { id: created.id },
      include: {
        category: true,
        images: { orderBy: { position: 'asc' } },
        variants: { orderBy: { price: 'asc' } },
      },
    });
  });

  sendSuccess(res, product, null, 201);
});

// Cập nhật các trường thông tin cơ bản của sản phẩm (partial update, bỏ qua các trường undefined).
// Biến thể và hình ảnh được tách sang các endpoint riêng để tránh ghi đè nhầm dữ liệu.
export const update = asyncHandler(async (req: Request, res: Response) => {
  const { categoryId, name, slug, description, brand, status, attributes } = req.body;
  sendSuccess(
    res,
    await updateProduct(scope(req), req.params.id as string, {
      categoryId,
      name,
      slug,
      description,
      brand,
      status,
      attributes,
    }),
  );
});

// Lưu toàn bộ form chỉnh sửa sản phẩm ở admin: cập nhật thông tin sản phẩm, sửa biến thể cũ và thêm biến thể mới.
// Tồn kho của biến thể đã tồn tại bị route từ chối chỉnh trực tiếp theo quy tắc sổ kho (ADR-007).
export const updateWithVariants = asyncHandler(async (req: Request, res: Response) => {
  const {
    categoryId,
    name,
    slug,
    description,
    brand,
    status,
    attributes,
    variants,
  } = req.body;
  const fields = { categoryId, name, slug, description, brand, status, attributes };
  sendSuccess(
    res,
    await saveProductForm(
      scope(req),
      req.params.id as string,
      fields,
      variants as VariantRow[],
      req.user?.id ?? null,
    ),
  );
});

// Cập nhật giá bán, giá gốc và nhãn của một biến thể riêng lẻ.
// Không cho sửa trực tiếp tồn kho ở đây để tránh ghi đè mất các đơn bán phát sinh đồng thời (ADR-007).
export const updateVariant = asyncHandler(async (req: Request, res: Response) => {
  const variantId = req.params.variantId as string;
  const { price, compareAtPrice, label } = req.body;

  const variant = await variantInShop(scope(req), variantId);

  // Mọi thay đổi tồn kho phải đi qua POST /products/variants/:id/stock-movements (ADR-007).
  // Khóa dòng sản phẩm và cập nhật lại minPrice (khóa sắp xếp) trong cùng transaction khi đổi giá.
  const updated = await prisma.$transaction(async (tx) => {
    await lockProduct(tx, variant.productId);
    const row = await patchVariant(tx, variant.id, { price, compareAtPrice, label });
    if (price !== undefined) {
      await refreshMinPrice(tx, variant.productId);
    }
    return row;
  });

  sendSuccess(res, updated);
});

// Điều chỉnh tồn kho vật lý của biến thể theo chênh lệch (nhập/hỏng/trả/khác) hoặc kiểm kê và ghi sổ kho.
// Quy tắc khóa bản ghi và không cho tồn kho giảm thấp hơn số lượng đang giữ chỗ nằm ở inventory.service.ts.
export const createStockMovement = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa đăng nhập');
  }

  const variantId = req.params.variantId as string;
  const { type, delta, reason, countedQuantity, note } = req.body;
  const input =
    type === STOCK_MOVEMENT_TYPE.STOCKTAKE
      ? {
          type: STOCK_MOVEMENT_TYPE.STOCKTAKE,
          countedQuantity: Number(countedQuantity),
          note: note ?? null,
        }
      : {
          type: STOCK_MOVEMENT_TYPE.ADJUST,
          delta: Number(delta),
          reason,
          note: note ?? null,
        };

  const userId = req.user.id;
  await variantInShop(scope(req), variantId);

  const variant = await prisma.$transaction((tx) =>
    adjustStockByAdmin(tx, variantId, input, userId),
  );
  sendSuccess(res, variant, null, 201);
});

// Lấy lịch sử biến động tồn kho (sổ kho) của một biến thể theo thứ tự mới nhất trước cho trang quản trị.
export const listStockMovements = asyncHandler(async (req: Request, res: Response) => {
  const variantId = req.params.variantId as string;
  await variantInShop(scope(req), variantId);

  const { page, take, skip } = parsePagination(req.query, 20, 100);
  const where = { variantId };

  const [items, total] = await Promise.all([
    prisma.inventoryMovement.findMany({
      where,
      orderBy: { seq: 'desc' },
      skip,
      take,
      // Lấy thêm order.code để trang quản trị mở nhanh đơn hàng theo mã (/admin/don-hang?ma=…).
      select: {
        id: true,
        delta: true,
        quantityAfter: true,
        reason: true,
        note: true,
        orderId: true,
        createdAt: true,
        user: { select: { id: true, fullName: true, email: true } },
        order: { select: { code: true } },
      },
    }),
    prisma.inventoryMovement.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Gắn URL ảnh đã tải lên Cloudinary vào sản phẩm; ảnh mới luôn đặt ở cuối để không làm đổi ảnh bìa.
export const addImage = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const { url, altText } = req.body;

  const product = await productInShop(scope(req), id);

  const last = await prisma.productImage.findFirst({
    where: { productId: product.id },
    orderBy: { position: 'desc' },
  });

  const image = await prisma.productImage.create({
    data: {
      productId: product.id,
      url,
      altText: altText || product.name,
      position: last ? last.position + 1 : 0,
    },
  });

  sendSuccess(res, image, null, 201);
});

// Cập nhật văn bản thay thế (altText) hoặc vị trí hiển thị của một ảnh sản phẩm.
export const updateImage = asyncHandler(async (req: Request, res: Response) => {
  const imageId = req.params.imageId as string;
  const { altText, position } = req.body;

  const existing = await imageInShop(scope(req), imageId);

  const data: Prisma.ProductImageUpdateInput = {};
  if (altText !== undefined) {
    data.altText = altText;
  }
  if (position !== undefined) {
    data.position = position;
  }

  const updated = await prisma.productImage.update({
    where: { id: existing.id },
    data,
  });
  sendSuccess(res, updated);
});

// Lưu lại thứ tự hiển thị toàn bộ ảnh của sản phẩm (ảnh đầu tiên là ảnh bìa).
export const updateImageOrder = asyncHandler(async (req: Request, res: Response) => {
  await reorderImages(scope(req), req.params.id as string, req.body.ids as string[]);
  sendSuccess(res, { message: 'Đã lưu thứ tự ảnh' });
});

// Gỡ bỏ một ảnh khỏi sản phẩm.
export const removeImage = asyncHandler(async (req: Request, res: Response) => {
  const imageId = req.params.imageId as string;
  const existing = await imageInShop(scope(req), imageId);

  await prisma.productImage.delete({ where: { id: existing.id } });
  sendSuccess(res, { message: 'Đã xoá ảnh' });
});

// Xóa vĩnh viễn sản phẩm cùng toàn bộ ảnh và biến thể nếu không có đơn hàng đang giữ chỗ thanh toán.
// Khóa dòng sản phẩm trước rồi mới kiểm tra biến thể (đồng nhất thứ tự khóa với các luồng khác để tránh deadlock).
export const remove = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  await productInShop(scope(req), id);

  await prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    await assertNothingHeld(tx, { productId: id });
    await tx.productImage.deleteMany({ where: { productId: id } });
    await tx.productVariant.deleteMany({ where: { productId: id } });
    await tx.product.delete({ where: { id } });
  });

  sendSuccess(res, { message: 'Đã xoá sản phẩm' });
});

// Thêm một biến thể mới vào sản phẩm hiện có và tính lại giá thấp nhất trong cùng transaction.
export const addVariant = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const { sku, price, compareAtPrice, stockQuantity, label } = req.body;

  const product = await productInShop(scope(req), id);

  const variant = await prisma.$transaction(async (tx) => {
    await lockProduct(tx, product.id);
    const created = await insertVariant(
      tx,
      product.id,
      { sku, price, compareAtPrice, stockQuantity, label },
      req.user?.id ?? null,
    );
    await refreshMinPrice(tx, product.id);
    return created;
  });

  sendSuccess(res, variant, null, 201);
});

// Xóa một biến thể của sản phẩm; đảm bảo sản phẩm luôn còn ít nhất một biến thể và không có đơn đang giữ chỗ.
export const removeVariant = asyncHandler(async (req: Request, res: Response) => {
  const variantId = req.params.variantId as string;

  const existing = await variantInShop(scope(req), variantId);

  // Đếm số biến thể dưới khóa sản phẩm để chống race condition khi hai yêu cầu xóa chạy đồng thời,
  // đồng thời cập nhật lại minPrice phòng trường hợp vừa xóa đúng biến thể có giá thấp nhất.
  await prisma.$transaction(async (tx) => {
    await lockProduct(tx, existing.productId);
    const variantCount = await tx.productVariant.count({
      where: { productId: existing.productId },
    });
    if (variantCount <= 1) {
      throw new ApiError(
        400,
        'LAST_VARIANT',
        'Không thể xóa biến thể duy nhất của sản phẩm. Một sản phẩm phải có ít nhất một biến thể.',
      );
    }
    await assertNothingHeld(tx, { productId: existing.productId, variantId });
    await tx.productVariant.delete({ where: { id: variantId } });
    await refreshMinPrice(tx, existing.productId);
  });

  sendSuccess(res, { message: 'Đã xóa biến thể' });
});

export default {
  createStockMovement,
  listStockMovements,
  addVariant,
  removeVariant,
  list,
  getBySlug,
  adminList,
  adminGet,
  resolve,
  create,
  update,
  updateWithVariants,
  updateVariant,
  addImage,
  updateImage,
  updateImageOrder,
  removeImage,
  remove,
};

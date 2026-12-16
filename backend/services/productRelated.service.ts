// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 6/8] Xem: docs/REBUILD_INDEX.md
// Quản lý danh sách sản phẩm "Thường mua kèm" (spec 2026-11-10, ADR-026) — liên kết một chiều
// theo thứ tự admin chọn. Route đã kiểm tra cấu trúc danh sách (tối đa 4, không trùng, không tự
// trỏ chính mình); service này kiểm tra sự tồn tại và phạm vi cửa hàng của các sản phẩm.

import { PRODUCT_STATUS } from '../constants/product';
import ApiError from '../utils/ApiError';
import prisma from './prisma';
import { productInShop, type Scope } from './productAdmin.service';

export const MAX_RELATED = 4;

const invalidIds = (msg: string) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ', [
    { type: 'field', path: 'ids', location: 'body', msg },
  ]);

export type RelatedRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
};

// Dành cho form quản trị: trả về toàn bộ sản phẩm mua kèm bất kể trạng thái để admin vẫn thấy và
// gỡ được những sản phẩm đã ẩn.
export async function adminRelated(productId: string): Promise<RelatedRow[]> {
  const rows = await prisma.productRelated.findMany({
    where: { productId },
    orderBy: { position: 'asc' },
    select: {
      relatedProduct: {
        select: { id: true, name: true, slug: true, status: true },
      },
    },
  });
  return rows.map((r) => r.relatedProduct);
}

// Thay thế toàn bộ danh sách mua kèm trong một transaction để không bao giờ hiển thị danh sách
// lưu dở dang. Chỉ chấp nhận sản phẩm cùng cửa hàng (sản phẩm storefront khác sẽ bị 404).
export async function setRelated(
  scope: Scope,
  productId: string,
  ids: string[],
): Promise<RelatedRow[]> {
  await productInShop(scope, productId);

  if (ids.length > 0) {
    const found = await prisma.product.count({
      where: { id: { in: ids }, categoryId: { in: scope.shopIds } },
    });
    if (found !== ids.length) {
      throw invalidIds('Có sản phẩm không tồn tại hoặc không thuộc cửa hàng này');
    }
  }

  await prisma.$transaction([
    prisma.productRelated.deleteMany({ where: { productId } }),
    prisma.productRelated.createMany({
      data: ids.map((relatedProductId, position) => ({
        productId,
        relatedProductId,
        position,
      })),
    }),
  ]);
  return adminRelated(productId);
}

// Dành cho trang chi tiết công khai: chỉ lấy sản phẩm đang bán, kèm ảnh đầu tiên và danh sách
// biến thể sắp xếp theo giá tăng dần (biến thể còn hàng rẻ nhất làm lựa chọn mặc định).
export async function publicRelated(productId: string) {
  const rows = await prisma.productRelated.findMany({
    where: { productId, relatedProduct: { status: PRODUCT_STATUS.ACTIVE } },
    orderBy: { position: 'asc' },
    select: {
      relatedProduct: {
        select: {
          id: true,
          name: true,
          slug: true,
          brand: true,
          images: { orderBy: { position: 'asc' }, take: 1 },
          variants: { orderBy: { price: 'asc' } },
        },
      },
    },
  });
  return rows.map((r) => r.relatedProduct);
}

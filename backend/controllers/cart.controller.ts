// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 4/6] Xem: docs/REBUILD_INDEX.md
// Controller quản lý giỏ hàng (mỗi người dùng có một giỏ riêng cho từng brand).
// Giỏ chỉ lưu biến thể và số lượng, không lưu giá: giá luôn được đọc lại từ DB mỗi lần xem giỏ
// và khi đặt hàng để tránh giữ giá cũ.

import crypto from 'crypto';
import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { PRODUCT_STATUS } from '../constants/product';
import { hasProduct } from '../utils/orderItems';

// Số lượng tối đa cho một dòng sản phẩm, khớp với ràng buộc `max: 99` ở routes/cart.route.ts.
const MAX_LINE_QUANTITY = 99;

// Số dòng sản phẩm khác nhau tối đa trong một giỏ (checkout cần khóa và cập nhật toàn bộ các
// dòng này trong một transaction nên cần giới hạn chặn trên).
const MAX_CART_LINES = 50;

// Lấy giỏ hàng hiện tại của người dùng theo brand (trả về giỏ rỗng nếu chưa có) và tính lại
// thành tiền theo giá mới nhất. Mỗi dòng tự gắn cảnh báo thay vì làm lỗi cả request để giao diện
// vẫn hiển thị được giỏ hàng; `hasIssues` giúp frontend khóa nút thanh toán mà không cần tự duyệt.
export const getCart = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const cart = await prisma.cart.findUnique({
    where: {
      userId_brandSlug: { userId: req.user.id, brandSlug: req.brand.slug },
    },
    include: {
      items: {
        orderBy: { createdAt: 'asc' },
        include: {
          variant: {
            include: {
              product: {
                include: {
                  images: { orderBy: { position: 'asc' }, take: 1 },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!cart) {
    return sendSuccess(res, {
      id: null,
      brandSlug: req.brand.slug,
      items: [],
      subtotal: 0,
      hasIssues: false,
    });
  }

  const items = cart.items.filter(hasProduct).map((item) => {
    const { variant } = item;
    // Tồn kho khả dụng trừ đi phần đang được giữ chỗ (reservedQuantity) cho các đơn chờ xử lý khác.
    const available = variant.stockQuantity - variant.reservedQuantity;
    const warnings: string[] = [];

    if (variant.product.status !== PRODUCT_STATUS.ACTIVE) {
      warnings.push('UNAVAILABLE');
    } else if (available <= 0) {
      warnings.push('OUT_OF_STOCK');
    } else if (item.quantity > available) {
      warnings.push('INSUFFICIENT_STOCK');
    }

    return {
      id: item.id,
      quantity: item.quantity,
      unitPrice: variant.price,
      lineTotal: variant.price * item.quantity,
      available,
      warnings,
      variant: {
        id: variant.id,
        sku: variant.sku,
        variantAttributes: variant.variantAttributes,
        imageUrl: variant.imageUrl || variant.product.images[0]?.url || null,
      },
      product: {
        id: variant.product.id,
        name: variant.product.name,
        slug: variant.product.slug,
      },
    };
  });

  sendSuccess(res, {
    id: cart.id,
    brandSlug: cart.brandSlug,
    items,
    subtotal: items.reduce((sum, i) => sum + i.lineTotal, 0),
    hasIssues: items.some((i) => i.warnings.length > 0),
  });
});

// Thêm một biến thể vào giỏ hàng (tự tạo giỏ nếu chưa có, cộng dồn nếu biến thể đã nằm trong giỏ).
// Tồn kho chỉ trả về cảnh báo mềm ở bước này vì bước kiểm tra và giữ tồn kho chính thức diễn ra
// lúc checkout.
export const addItem = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const { variantId } = req.body;
  // Route validator (isInt) chấp nhận cả chuỗi số như "2", nhưng câu INSERT raw cần số nguyên thật.
  const quantity = Number(req.body.quantity ?? 1);

  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    include: { product: true },
  });
  if (!variant || !hasProduct({ variant })) {
    throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể sản phẩm');
  }

  if (variant.product.status !== PRODUCT_STATUS.ACTIVE) {
    throw new ApiError(409, 'PRODUCT_UNAVAILABLE', 'Sản phẩm hiện không bán');
  }

  // Chặn thêm biến thể thuộc brand khác vào giỏ hiện tại để tránh mua nhầm hàng sang brand khác.
  if (!req.brand.categoryIds.includes(variant.product.categoryId)) {
    throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể sản phẩm');
  }

  const userId = req.user.id;
  const brandSlug = req.brand.slug;

  // Dùng `INSERT ... ON CONFLICT` trong cùng một transaction thay vì Prisma upsert (vốn là SELECT
  // rồi INSERT dễ đụng unique index khi người dùng bấm thêm nhiều lần song song trên mạng chậm).
  // Ghi vào dòng Cart cũng đồng thời khóa dòng này để tuần tự hóa với luồng checkout, tránh trường
  // hợp checkout đọc giỏ cũ rồi xóa sạch sau khi lệnh add vừa cộng thêm số lượng.
  const item = await prisma.$transaction(async (tx) => {
    const [cart] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "Cart" ("id", "userId", "brandSlug", "updatedAt")
      VALUES (${crypto.randomUUID()}, ${userId}, ${brandSlug}, now())
      ON CONFLICT ("userId", "brandSlug") DO UPDATE SET "updatedAt" = now()
      RETURNING "id"`;

    const otherLines = await tx.cartItem.count({
      where: { cartId: cart.id, variantId: { not: variantId } },
    });
    if (otherLines >= MAX_CART_LINES) {
      throw new ApiError(
        409,
        'CART_FULL',
        `Giỏ hàng chỉ chứa tối đa ${MAX_CART_LINES} sản phẩm khác nhau`,
      );
    }

    // Dùng LEAST để giới hạn tối đa 99 sản phẩm trên cả tổng cộng dồn (tránh bấm thêm 99 hai lần
    // thành 198 do validator route chỉ kiểm tra từng request riêng lẻ).
    const [line] = await tx.$queryRaw<{ id: string; quantity: number }[]>`
      INSERT INTO "CartItem" ("id", "cartId", "variantId", "quantity")
      VALUES (${crypto.randomUUID()}, ${cart.id}, ${variantId}, ${quantity})
      ON CONFLICT ("cartId", "variantId")
        DO UPDATE SET "quantity" = LEAST("CartItem"."quantity" + EXCLUDED."quantity", ${MAX_LINE_QUANTITY})
      RETURNING "id", "quantity"`;
    return line;
  });

  const available = variant.stockQuantity - variant.reservedQuantity;
  const warning = item.quantity > available ? 'INSUFFICIENT_STOCK' : null;

  sendSuccess(
    res,
    { id: item.id, quantity: item.quantity, available, warning },
    null,
    201,
  );
});

// Khóa dòng Cart của người dùng (`FOR UPDATE`) trong transaction hiện tại — trùng với khóa mà
// createOrder dùng trước khi đọc giỏ, giúp tuần tự hóa thao tác sửa/xóa dòng với luồng checkout.
async function lockCart(
  tx: Prisma.TransactionClient,
  userId: string,
  brandSlug: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Cart" WHERE "userId" = ${userId} AND "brandSlug" = ${brandSlug} FOR UPDATE`;
}

// Đặt lại chính xác số lượng cho một dòng trong giỏ (thay thế thay vì cộng dồn để an toàn khi
// client retry). Dòng luôn được tra cứu gắn với giỏ của người dùng hiện tại để tránh sửa nhầm giỏ
// của tài khoản khác.
export const updateItem = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const { quantity } = req.body;
  const id = req.params.id as string;
  const { userId, brandSlug } = { userId: req.user.id, brandSlug: req.brand.slug };

  const { item, updated } = await prisma.$transaction(async (tx) => {
    // Khóa dòng Cart trước để chờ nếu checkout đang chạy: tránh trường hợp cập nhật số lượng vào
    // dòng mà checkout đã đọc xong rồi bị xóa mất. Nếu checkout đã lấy dòng đó thì trả về 404.
    await lockCart(tx, userId, brandSlug);

    const item = await tx.cartItem.findFirst({
      where: { id, cart: { userId, brandSlug } },
      include: { variant: true },
    });
    if (!item) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Không tìm thấy sản phẩm trong giỏ');
    }

    const updated = await tx.cartItem.update({
      where: { id: item.id },
      data: { quantity },
    });
    return { item, updated };
  });

  const available = item.variant.stockQuantity - item.variant.reservedQuantity;
  const warning = updated.quantity > available ? 'INSUFFICIENT_STOCK' : null;

  sendSuccess(res, { id: updated.id, quantity: updated.quantity, available, warning });
});

// Xóa một dòng sản phẩm khỏi giỏ hàng của người dùng hiện tại.
// Xóa dòng cuối cùng vẫn giữ lại bản ghi Cart rỗng để lần thêm sau không phải tạo mới.
export const removeItem = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const id = req.params.id as string;
  const { userId, brandSlug } = { userId: req.user.id, brandSlug: req.brand.slug };

  await prisma.$transaction(async (tx) => {
    // Khóa dòng Cart giống updateItem để tránh race condition với checkout: hoặc xóa trước khi
    // đơn đọc giỏ (món hàng không vào đơn), hoặc sau khi checkout xong (món đã mất -> trả 404).
    await lockCart(tx, userId, brandSlug);

    const { count } = await tx.cartItem.deleteMany({
      where: { id, cart: { userId, brandSlug } },
    });
    if (count === 0) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Không tìm thấy sản phẩm trong giỏ');
    }
  });

  sendSuccess(res, { message: 'Đã xoá khỏi giỏ hàng' });
});

export default { getCart, addItem, updateItem, removeItem };

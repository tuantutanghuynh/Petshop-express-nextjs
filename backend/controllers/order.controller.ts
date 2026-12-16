// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 5/6] Xem: docs/REBUILD_INDEX.md
// Controller xử lý đặt hàng (checkout) và quản lý vòng đời đơn hàng.
// Luôn tính lại giá từ DB và trừ/giữ tồn kho bằng câu UPDATE có điều kiện để tránh bán quá tồn.

import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import {
  claimForSale,
  recordSale,
  restockCancelled,
  sellReserved,
} from '../services/inventory.service';
import { parsePagination } from '../utils/pagination';
import { escapeLike } from '../utils/searchText';
import { generateOrderCode, withFreshCode } from '../utils/orderCode';
import { hasProduct, inLockOrder } from '../utils/orderItems';
import { PRODUCT_STATUS, MAX_DB_INT } from '../constants/product';
import {
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ORDER_TRANSITIONS,
  PAYMENT_WINDOW_HOURS,
  SHIPPING_FEE_NOT_CALCULATED,
} from '../constants/order';

// Kiểm tra chuyển trạng thái hợp lệ theo state machine, tránh gán trực tiếp
// làm đơn CANCELLED (đã hoàn kho) quay lại CONFIRMED.
function assertTransition(from: string, to: string): void {
  const allowed = ORDER_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    throw new ApiError(
      409,
      'INVALID_STATE_TRANSITION',
      `Không thể chuyển đơn từ ${from} sang ${to}`
    );
  }
}

// Trả lỗi 409 khi đơn hàng bị thao tác khác thay đổi trạng thái giữa lúc đọc và ghi.
function orderChangedConcurrently(): ApiError {
  return new ApiError(
    409,
    'ORDER_STATE_CHANGED',
    'Đơn hàng vừa được cập nhật bởi thao tác khác, vui lòng tải lại'
  );
}

// Tạo đơn hàng từ giỏ trong 1 transaction: tính lại giá từ DB, giữ/trừ kho, tạo đơn và xoá giỏ.
// Chuyển khoản chỉ giữ chỗ (reservedQuantity) trong PAYMENT_WINDOW_HOURS; COD trừ kho ngay.
export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const { paymentMethod, note } = req.body;
  // Chỉ lấy các field đã validate, tránh client nhồi JSON tuỳ ý vào cột shippingAddress.
  const { fullName, phone, addressLine, city } = req.body.shippingAddress;
  const shippingAddress = { fullName, phone, addressLine, city };
  const userId = req.user.id;
  const brandSlug = req.brand.slug;
  const isCod = paymentMethod === PAYMENT_METHOD.COD;
  const idempotencyKey = req.get('Idempotency-Key') || null;

  const { order, replayed } = await withFreshCode(() =>
    prisma.$transaction(
      async (tx) => {
        // Khoá dòng giỏ hàng trước khi đọc để chống double click hoặc retry gửi 2 yêu cầu đặt hàng đồng thời.
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Cart" WHERE "userId" = ${userId} AND "brandSlug" = ${brandSlug} FOR UPDATE`;

        // Kiểm tra Idempotency-Key sau khi khoá giỏ để request trùng lặp theo đúng userId
        // chờ transaction đầu xong rồi trả lại đơn đã tạo, thay vì báo CART_EMPTY.
        if (idempotencyKey) {
          const existing = await tx.order.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey } },
            include: { items: true },
          });
          if (existing) {
            return { order: existing, replayed: true };
          }
        }

        const cartItems = locked.length
          ? await tx.cartItem.findMany({
              where: { cartId: locked[0].id },
              include: { variant: { include: { product: true } } },
            })
          : [];

        if (cartItems.length === 0) {
          throw new ApiError(422, 'CART_EMPTY', 'Giỏ hàng đang trống');
        }

        if (!cartItems.every(hasProduct)) {
          throw new ApiError(
            409,
            'PRODUCT_UNAVAILABLE',
            'Một sản phẩm trong giỏ vừa ngừng bán. Vui lòng xem lại giỏ hàng.'
          );
        }

        const unavailable = cartItems.find(
          (i) => i.variant.product.status !== PRODUCT_STATUS.ACTIVE
        );
        if (unavailable) {
          throw new ApiError(
            409,
            'PRODUCT_UNAVAILABLE',
            `Sản phẩm "${unavailable.variant.product.name}" hiện không bán`
          );
        }

        // Sắp xếp item theo thứ tự khoá thống nhất giữa các luồng để tránh deadlock (xem inLockOrder).
        const items = inLockOrder(cartItems);

        // Kiểm tra tràn cột INTEGER trước khi giữ/trừ kho để tránh lỗi 500 lúc INSERT.
        const subtotal = items.reduce(
          (sum, i) => sum + i.variant.price * i.quantity,
          0
        );
        if (subtotal + SHIPPING_FEE_NOT_CALCULATED > MAX_DB_INT) {
          throw new ApiError(
            422,
            'ORDER_TOO_LARGE',
            'Giá trị đơn hàng vượt giới hạn, vui lòng tách thành nhiều đơn hoặc liên hệ shop'
          );
        }

        for (const item of items) {
          // Kiểm tra và trừ/giữ tồn kho ngay trong câu UPDATE có điều kiện (chống race condition
          // khi nhiều người cùng mua sản phẩm cuối). COD trừ kho ngay; chuyển khoản chỉ giữ chỗ.
          const claimed = isCod
            ? await claimForSale(tx, item.variantId, item.quantity)
            : (await tx.$executeRaw`
              UPDATE "ProductVariant"
              SET "reservedQuantity" = "reservedQuantity" + ${item.quantity}
              WHERE "id" = ${item.variantId}
                AND "stockQuantity" - "reservedQuantity" >= ${item.quantity}`) === 1;

          if (!claimed) {
            throw new ApiError(
              409,
              'OUT_OF_STOCK',
              `Sản phẩm "${item.variant.product.name}" không đủ hàng`
            );
          }
        }

        const shippingFee = SHIPPING_FEE_NOT_CALCULATED;

        const created = await tx.order.create({
          data: {
            code: generateOrderCode(),
            userId,
            brandSlug,
            orderStatus: isCod ? ORDER_STATUS.CONFIRMED : ORDER_STATUS.PENDING_PAYMENT,
            paymentMethod,
            paymentStatus: isCod ? PAYMENT_STATUS.UNPAID : PAYMENT_STATUS.PENDING,
            subtotal,
            shippingFee,
            grandTotal: subtotal + shippingFee,
            shippingAddress,
            note: note || null,
            // Đơn COD xác nhận ngay nên không hết hạn; đơn chuyển khoản có hạn để giải phóng kho nếu quá giờ.
            expiresAt: isCod
              ? null
              : new Date(Date.now() + PAYMENT_WINDOW_HOURS * 3600 * 1000),
            idempotencyKey,
            items: {
              create: items.map((i) => ({
                variantId: i.variantId,
                // Lưu snapshot thông tin sản phẩm và giá tại thời điểm mua để không lệch nếu sau này sửa/xoá.
                productName: i.variant.product.name,
                sku: i.variant.sku,
                unitPrice: i.variant.price,
                quantity: i.quantity,
                lineTotal: i.variant.price * i.quantity,
              })),
            },
          },
          include: { items: true },
        });

        if (isCod) {
          for (const item of items)
            await recordSale(tx, item.variantId, item.quantity, created.id);
        }

        await tx.cartItem.deleteMany({ where: { cartId: locked[0].id } });

        return { order: created, replayed: false };
      },
      { timeout: 15000 }
    )
  );

  // Trả 201 khi vừa tạo đơn mới, 200 khi phát lại đơn đã tạo trước đó theo Idempotency-Key.
  sendSuccess(res, order, null, replayed ? 200 : 201);
});

// Lấy danh sách đơn hàng của chính người dùng đang đăng nhập (mới nhất trước).
// Bộ lọc userId là kiểm soát quyền truy cập để khách không xem được đơn của người khác.
export const listMyOrders = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user || !req.brand) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const { page, take, skip } = parsePagination(req.query, 10, 50);
  const where: Prisma.OrderWhereInput = {
    userId: req.user.id,
    brandSlug: req.brand.slug,
  };

  const [items, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { items: true },
      skip,
      take,
    }),
    prisma.order.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Lấy chi tiết một đơn hàng theo mã code, bắt buộc khớp userId để chống truy cập trái phép.
export const getMyOrder = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa xác thực');
  }

  const code = req.params.code as string;
  const order = await prisma.order.findFirst({
    where: { code, userId: req.user.id },
    include: {
      items: {
        include: {
          variant: {
            select: {
              product: { select: { id: true, slug: true } },
            },
          },
        },
      },
    },
  });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng');
  }

  // Kèm thông tin product cho tính năng "Viết đánh giá" (ADR-027); trả null nếu variant đã bị xoá và không lộ object variant.
  const items = order.items.map(({ variant, ...item }) => ({
    ...item,
    product: variant?.product ?? null,
  }));

  sendSuccess(res, { ...order, items });
});

// Danh sách đơn hàng phía admin theo thương hiệu, hỗ trợ lọc trạng thái và tìm kiếm (?q=).
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  if (!req.brand) {
    throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu thông tin thương hiệu');
  }

  const { orderStatus, paymentStatus, q } = req.query;
  const { page, take, skip } = parsePagination(req.query, 20, 100);

  const where: Prisma.OrderWhereInput = { brandSlug: req.brand.slug };
  if (orderStatus && typeof orderStatus === 'string') {
    where.orderStatus = orderStatus;
  }
  if (paymentStatus && typeof paymentStatus === 'string') {
    where.paymentStatus = paymentStatus;
  }

  // Tìm theo mã đơn, SĐT hoặc tên/email tài khoản; escapeLike để xử lý ký tự % và _.
  // SĐT được chuẩn hoá chỉ lấy chữ số trong SQL (yêu cầu >= 3 số để tránh khớp quá rộng).
  if (typeof q === 'string') {
    const term = escapeLike(q.trim());
    const digits = q.replace(/\D/g, '');
    const phoneMatches = digits.length >= 3
      ? await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Order"
          WHERE "brandSlug" = ${req.brand.slug}
            AND regexp_replace("shippingAddress"->>'phone', '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
      : [];

    where.OR = [
      { code: { contains: term, mode: 'insensitive' } },
      ...(phoneMatches.length > 0 ? [{ id: { in: phoneMatches.map((r) => r.id) } }] : []),
      { user: { fullName: { contains: term, mode: 'insensitive' } } },
      { user: { email: { contains: term, mode: 'insensitive' } } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        items: true,
        user: { select: { id: true, email: true, fullName: true } },
      },
      skip,
      take,
    }),
    prisma.order.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Xác nhận đã nhận tiền cho đơn chuyển khoản: giải phóng reservedQuantity và trừ stockQuantity thực tế.
// Luồng này cũng là điểm tích hợp sẵn cho webhook cổng thanh toán VNPay về sau.
export const confirmPayment = asyncHandler(async (req: Request, res: Response) => {
  if (!req.brand) {
    throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu thông tin thương hiệu');
  }

  const order = await prisma.order.findFirst({
    where: { id: req.params.id as string, brandSlug: req.brand.slug },
    include: { items: true },
  });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng');
  }

  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    throw new ApiError(409, 'ALREADY_PAID', 'Đơn hàng đã được thanh toán');
  }
  assertTransition(order.orderStatus, ORDER_STATUS.CONFIRMED);

  const updated = await prisma.$transaction(async (tx) => {
    // Chống race condition (double click, huỷ đơn hoặc job quét hết hạn chạy đồng thời):
    // chỉ request cập nhật thành công qua conditional UPDATE mới được phép trừ kho.
    const claimed = await tx.order.updateMany({
      where: {
        id: order.id,
        orderStatus: order.orderStatus,
        paymentStatus: { not: PAYMENT_STATUS.PAID },
      },
      data: {
        orderStatus: ORDER_STATUS.CONFIRMED,
        paymentStatus: PAYMENT_STATUS.PAID,
        paidAt: new Date(),
        expiresAt: null,
      },
    });
    if (claimed.count !== 1) {
      throw orderChangedConcurrently();
    }

    for (const item of inLockOrder(order.items)) {
      if (!item.variantId) {
        // Variant đã bị xoá; snapshot vẫn giữ nguyên thông tin đơn.
        continue;
      }
      await sellReserved(
        tx,
        item.variantId,
        item.quantity,
        order.id,
        req.user?.id ?? null
      );
    }

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
  });

  sendSuccess(res, updated);
});

// Quy đổi trạng thái thanh toán khi huỷ đơn: đã trả -> chờ hoàn tiền, chờ chuyển khoản -> hết hạn,
// còn COD giữ nguyên UNPAID.
const PAYMENT_AFTER_CANCEL: Record<string, string> = {
  [PAYMENT_STATUS.PAID]: PAYMENT_STATUS.REFUND_PENDING,
  [PAYMENT_STATUS.PENDING]: PAYMENT_STATUS.EXPIRED,
};

// Huỷ đơn hàng và hoàn kho tương ứng: đơn chưa thanh toán chỉ nhả reservedQuantity,
// đơn đã xác nhận hoàn lại về stockQuantity.
export const cancelOrder = asyncHandler(async (req: Request, res: Response) => {
  if (!req.brand) {
    throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu thông tin thương hiệu');
  }

  const order = await prisma.order.findFirst({
    where: { id: req.params.id as string, brandSlug: req.brand.slug },
    include: { items: true },
  });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng');
  }

  assertTransition(order.orderStatus, ORDER_STATUS.CANCELLED);

  const wasHoldingReservation = order.orderStatus === ORDER_STATUS.PENDING_PAYMENT;

  const updated = await prisma.$transaction(async (tx) => {
    // Khoá chuyển trạng thái bằng conditional UPDATE giống confirmPayment:
    // nếu đơn bị huỷ/xác nhận/hết hạn song song thì không cập nhật được dòng nào, tránh hoàn kho 2 lần.
    const claimed = await tx.order.updateMany({
      where: {
        id: order.id,
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
      },
      data: {
        orderStatus: ORDER_STATUS.CANCELLED,
        paymentStatus: PAYMENT_AFTER_CANCEL[order.paymentStatus] ?? order.paymentStatus,
        expiresAt: null,
      },
    });
    if (claimed.count !== 1) {
      throw orderChangedConcurrently();
    }

    for (const item of inLockOrder(order.items)) {
      if (!item.variantId) {
        continue;
      }
      if (wasHoldingReservation) {
        // Nhả lượng giữ chỗ không tạo biến động tồn kho vật lý.
        await tx.$executeRaw`
          UPDATE "ProductVariant"
          SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
          WHERE "id" = ${item.variantId}`;
      } else {
        await restockCancelled(
          tx,
          item.variantId,
          item.quantity,
          order.id,
          req.user?.id ?? null
        );
      }
    }

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
  });

  sendSuccess(res, updated);
});

// Đánh dấu đã hoàn tiền cho đơn bị huỷ (chuyển khoản thực hiện ngoài hệ thống).
// Dùng 1 câu UPDATE có điều kiện để chống bấm xác nhận hoàn tiền nhiều lần.
export const markRefunded = asyncHandler(async (req: Request, res: Response) => {
  if (!req.brand) {
    throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu thông tin thương hiệu');
  }

  const where = { id: req.params.id as string, brandSlug: req.brand.slug };
  const { count } = await prisma.order.updateMany({
    where: {
      ...where,
      orderStatus: ORDER_STATUS.CANCELLED,
      paymentStatus: PAYMENT_STATUS.REFUND_PENDING,
    },
    data: { paymentStatus: PAYMENT_STATUS.REFUNDED },
  });

  const order = await prisma.order.findFirst({ where, include: { items: true } });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng');
  }
  if (count !== 1) {
    throw new ApiError(409, 'NOT_AWAITING_REFUND', 'Đơn này không ở trạng thái chờ hoàn tiền');
  }

  sendSuccess(res, order);
});

// Cập nhật trạng thái giao vận: CONFIRMED -> PROCESSING -> COMPLETED (không thay đổi tồn kho).
// Đơn COD khi COMPLETED tự động ghi nhận đã thu tiền (PAID + paidAt); giới hạn theo X-Brand-Slug.
export const updateFulfilmentStatus = asyncHandler(async (req: Request, res: Response) => {
  if (!req.brand) {
    throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu thông tin thương hiệu');
  }

  const id = req.params.id as string;
  const nextStatus = req.body.status as string;

  const order = await prisma.order.findFirst({
    where: { id, brandSlug: req.brand.slug },
  });
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng');
  }

  assertTransition(order.orderStatus, nextStatus);

  const collectsCodCash =
    nextStatus === ORDER_STATUS.COMPLETED &&
    order.paymentStatus === PAYMENT_STATUS.UNPAID;

  const updated = await prisma.$transaction(async (tx) => {
    // Conditional UPDATE đảm bảo đơn chưa bị admin khác đổi trạng thái song song.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, orderStatus: order.orderStatus },
      data: {
        orderStatus: nextStatus,
        ...(collectsCodCash && {
          paymentStatus: PAYMENT_STATUS.PAID,
          paidAt: new Date(),
        }),
      },
    });
    if (claimed.count !== 1) {
      throw orderChangedConcurrently();
    }

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
  });

  sendSuccess(res, updated);
});

export default {
  createOrder,
  listMyOrders,
  getMyOrder,
  adminList,
  confirmPayment,
  cancelOrder,
  markRefunded,
  updateFulfilmentStatus,
};

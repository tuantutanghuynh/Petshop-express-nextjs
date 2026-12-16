// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 6/6] Xem: docs/REBUILD_INDEX.md
// Worker chạy nền để tự động huỷ các đơn chuyển khoản quá hạn thanh toán và hoàn trả
// lượng tồn kho đã giữ (`reservedQuantity`) về lại cho sản phẩm.

import prisma from '../services/prisma';
import { isShuttingDown, trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';
import { inLockOrder } from '../utils/orderItems';
import {
  ORDER_STATUS,
  PAYMENT_STATUS,
  SWEEP_BATCH_SIZE,
  SWEEP_INTERVAL_MINUTES,
} from '../constants/order';

// Huỷ toàn bộ đơn hàng quá hạn thanh toán và hoàn lại số lượng tồn kho đã giữ,
// trả về số đơn đã xử lý thành công.
//
// Mỗi đơn được chiếm quyền xử lý bằng câu UPDATE có điều kiện trước khi đụng vào tồn kho,
// giúp chạy an toàn ngay cả khi có nhiều instance cùng chạy (tránh hoàn kho trùng làm sai
// lệch tồn kho thực tế). Mỗi đơn nằm trong một transaction riêng để một đơn lỗi không chặn
// việc hoàn kho của các đơn khác; đơn lỗi sẽ được thử lại ở lượt quét tiếp theo.
export async function releaseExpiredOrders(): Promise<number> {
  const failed: string[] = [];
  let released = 0;

  for (;;) {
    // Lấy từng lô đơn quá hạn; bỏ qua các đơn vừa lỗi trong lượt này để tránh lặp vô hạn
    const expired = await prisma.order.findMany({
      where: {
        orderStatus: ORDER_STATUS.PENDING_PAYMENT,
        expiresAt: { lt: new Date() },
        id: { notIn: failed },
      },
      include: { items: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: SWEEP_BATCH_SIZE,
    });

    if (expired.length === 0) {
      return released;
    }

    for (const order of expired) {
      // Dừng sớm nếu server đang tắt; các đơn còn lại sẽ được xử lý ở lần khởi động sau
      if (isShuttingDown()) {
        return released;
      }

      try {
        if (await releaseOrder(order)) {
          released += 1;
        }
      } catch (err) {
        failed.push(order.id);
        logger.error(
          { err, orderId: order.id },
          '[sweeper] Không huỷ được một đơn quá hạn, sẽ thử lại ở lượt sau',
        );
      }
    }
  }
}

// Huỷ một đơn hàng quá hạn và hoàn trả tồn kho đã giữ trong cùng một transaction.
// Trả về `true` nếu chính lần gọi này đã giành được quyền huỷ đơn.
async function releaseOrder(
  order: {
    id: string;
    items: { variantId: string | null; quantity: number }[];
  },
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Giành quyền huỷ đơn bằng UPDATE có điều kiện để chống race condition giữa nhiều instance
    const claimed = await tx.$executeRaw`
      UPDATE "Order"
      SET "orderStatus" = ${ORDER_STATUS.CANCELLED},
          "paymentStatus" = ${PAYMENT_STATUS.EXPIRED},
          "expiresAt" = NULL,
          "updatedAt" = NOW()
      WHERE "id" = ${order.id}
        AND "orderStatus" = ${ORDER_STATUS.PENDING_PAYMENT}`;

    // Instance khác hoặc quản trị viên đã xử lý đơn này trước đó
    if (claimed !== 1) {
      return false;
    }

    // Hoàn tồn kho theo thứ tự lock cố định để tránh deadlock
    for (const item of inLockOrder(order.items)) {
      // Biến thể đã bị xoá; thông tin chụp trong đơn hàng vẫn được giữ nguyên
      if (!item.variantId) {
        continue;
      }

      await tx.$executeRaw`
        UPDATE "ProductVariant"
        SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
        WHERE "id" = ${item.variantId}`;
    }

    return true;
  });
}

// Khởi chạy lịch quét định kỳ các đơn quá hạn và trả về timer để nơi gọi có thể dừng.
// Gọi `unref()` để timer không tự giữ tiến trình sống khi script cần thoát.
// Mọi lỗi đều được bắt và ghi log để tránh unhandled rejection trong timer làm sập server
// khi cơ sở dữ liệu gặp sự cố tạm thời.
export function startExpiredOrderSweeper(): NodeJS.Timeout {
  const run = () => {
    trackJob(releaseExpiredOrders())
      .then((n) => {
        if (n > 0) {
          logger.info(
            { released: n },
            `[sweeper] Đã huỷ ${n} đơn quá hạn và hoàn kho`,
          );
        }
      })
      .catch((err: Error) =>
        logger.error({ err }, '[sweeper] Lỗi khi dọn đơn quá hạn'),
      );
  };

  run();
  const timer = setInterval(run, SWEEP_INTERVAL_MINUTES * 60 * 1000);
  timer.unref();
  return timer;
}

export default { releaseExpiredOrders, startExpiredOrderSweeper };

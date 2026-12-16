// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 4/8] Xem: docs/REBUILD_INDEX.md
// Quản lý thay đổi tồn kho vật lý của biến thể sản phẩm và ghi sổ cái biến động kho (ADR-007).
// Mọi hàm đều chạy trong transaction của caller để cập nhật tồn kho và dòng lịch sử cùng commit
// hoặc cùng rollback, đảm bảo tổng delta theo từng biến thể luôn bằng stockQuantity.
//
// Có 2 kiểu ghi có chủ đích:
// - Luồng đặt hàng dùng câu lệnh delta có điều kiện (stock = stock + delta WHERE ...) trong một
//   query duy nhất, không đọc trước rồi ghi sau, tránh bán quá số lượng hoặc ghi đè khi checkout đồng thời.
// - Luồng admin điều chỉnh khóa dòng trước bằng FOR UPDATE vì cần báo rõ lý do từ chối
//   (thấp hơn số lượng đang giữ, vượt giới hạn cột) và kiểm kê cần đọc tồn hiện tại để tính delta.

import type { Prisma } from '@prisma/client';
import ApiError from '../utils/ApiError';
import { MAX_DB_INT } from '../constants/product';
import { MOVEMENT_REASON } from '../constants/inventory';

type Tx = Prisma.TransactionClient;

type MovementInput = {
  variantId: string;
  delta: number;
  reason: string;
  userId?: string | null;
  orderId?: string | null;
  note?: string | null;
};

// Ghi thêm một dòng vào sổ cái biến động kho.
// quantityAfter và sku lấy trực tiếp từ dòng biến thể hiện tại ngay sau khi tồn kho thay đổi
// trong cùng transaction (khi dòng biến thể đang bị khóa), nên seq phản ánh đúng thứ tự biến động.
async function writeMovement(tx: Tx, m: MovementInput): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO "InventoryMovement" ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "note", "userId", "orderId")
    SELECT gen_random_uuid()::text, v."id", v."sku", ${m.delta}, v."stockQuantity", ${m.reason}, ${m.note ?? null}, ${m.userId ?? null}, ${m.orderId ?? null}
    FROM "ProductVariant" v WHERE v."id" = ${m.variantId}`;
}

// Ghi nhận tồn kho ban đầu khi tạo sản phẩm hoặc thêm biến thể mới.
export async function recordOpening(
  tx: Tx,
  variantId: string,
  userId: string | null,
): Promise<void> {
  const v = await tx.productVariant.findUniqueOrThrow({
    where: { id: variantId },
    select: { stockQuantity: true },
  });

  await writeMovement(tx, {
    variantId,
    delta: v.stockQuantity,
    reason: MOVEMENT_REASON.OPENING,
    userId,
  });
}

// Thanh toán COD (bước 1): chỉ trừ tồn kho nếu số lượng khả dụng (stock - reserved) đủ.
// Trả về false nếu không đủ hàng để caller từ chối đơn. Dòng sổ cái sẽ được ghi ở recordSale
// sau khi đã có orderId, vẫn trong cùng transaction và khi dòng biến thể còn đang bị khóa bởi UPDATE này.
export async function claimForSale(
  tx: Tx,
  variantId: string,
  quantity: number,
): Promise<boolean> {
  const changed = await tx.$executeRaw`
    UPDATE "ProductVariant" SET "stockQuantity" = "stockQuantity" - ${quantity}
    WHERE "id" = ${variantId} AND "stockQuantity" - "reservedQuantity" >= ${quantity}`;

  return changed === 1;
}

// Thanh toán COD (bước 2): ghi dòng sổ cái tương ứng với lượng hàng đã trừ ở claimForSale.
export async function recordSale(
  tx: Tx,
  variantId: string,
  quantity: number,
  orderId: string,
): Promise<void> {
  await writeMovement(tx, {
    variantId,
    delta: -quantity,
    reason: MOVEMENT_REASON.SALE,
    orderId,
  });
}

// Xác nhận chuyển khoản thành công: chuyển số lượng đang giữ chỗ thành bán thật (giảm cả tồn và giữ chỗ).
export async function sellReserved(
  tx: Tx,
  variantId: string,
  quantity: number,
  orderId: string,
  userId: string | null,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "ProductVariant"
    SET "stockQuantity" = "stockQuantity" - ${quantity}, "reservedQuantity" = "reservedQuantity" - ${quantity}
    WHERE "id" = ${variantId}`;

  await writeMovement(tx, {
    variantId,
    delta: -quantity,
    reason: MOVEMENT_REASON.SALE,
    orderId,
    userId,
  });
}

// Hoàn kho cho đơn bị hủy khi hàng đã được trừ khỏi tồn kho trước đó.
export async function restockCancelled(
  tx: Tx,
  variantId: string,
  quantity: number,
  orderId: string,
  userId: string | null,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "ProductVariant" SET "stockQuantity" = "stockQuantity" + ${quantity} WHERE "id" = ${variantId}`;

  await writeMovement(tx, {
    variantId,
    delta: quantity,
    reason: MOVEMENT_REASON.CANCEL_RESTOCK,
    orderId,
    userId,
  });
}

type AdminMovement =
  | { type: 'ADJUST'; delta: number; reason: string; note?: string | null }
  | { type: 'STOCKTAKE'; countedQuantity: number; note?: string | null };

// Admin điều chỉnh tồn kho theo mức chênh lệch (ADJUST) hoặc theo số kiểm kê thực tế (STOCKTAKE).
// Khóa dòng biến thể bằng FOR UPDATE, kiểm tra ràng buộc nghiệp vụ rồi cập nhật tồn kho và ghi sổ cái.
export async function adjustStockByAdmin(
  tx: Tx,
  variantId: string,
  input: AdminMovement,
  userId: string,
) {
  // Khóa dòng biến thể trong transaction để tránh race condition khi đọc rồi ghi
  const [row] = await tx.$queryRaw<{ stockQuantity: number; reservedQuantity: number }[]>`
    SELECT "stockQuantity", "reservedQuantity" FROM "ProductVariant" WHERE "id" = ${variantId} FOR UPDATE`;

  if (!row) {
    throw new ApiError(404, 'VARIANT_NOT_FOUND', 'Không tìm thấy biến thể');
  }

  const isCount = input.type === 'STOCKTAKE';
  const newStock = isCount ? input.countedQuantity : row.stockQuantity + input.delta;
  const delta = newStock - row.stockQuantity;

  // Không cho phép đặt tồn kho thấp hơn số lượng đang giữ cho đơn chờ thanh toán
  if (newStock < row.reservedQuantity) {
    throw new ApiError(
      409,
      'STOCK_BELOW_RESERVED',
      `Không thể đặt tồn kho thấp hơn ${row.reservedQuantity} đang giữ cho đơn chờ thanh toán`,
    );
  }

  if (newStock > MAX_DB_INT) {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Tồn kho vượt giới hạn cho phép');
  }

  await tx.productVariant.update({
    where: { id: variantId },
    data: { stockQuantity: newStock },
  });

  await writeMovement(tx, {
    variantId,
    delta,
    reason: isCount ? MOVEMENT_REASON.STOCKTAKE : input.reason,
    note: input.note ?? null,
    userId,
  });

  return tx.productVariant.findUniqueOrThrow({ where: { id: variantId } });
}

export default {
  recordOpening,
  claimForSale,
  recordSale,
  sellReserved,
  restockCancelled,
  adjustStockByAdmin,
};

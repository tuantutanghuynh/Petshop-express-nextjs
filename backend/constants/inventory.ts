// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 1/8] Xem: docs/REBUILD_INDEX.md
// Định nghĩa các hằng số lý do và loại biến động tồn kho lưu trong bảng InventoryMovement (ADR-007).
// Vì cột trong schema là String thường nên mọi thao tác đọc/ghi phải dùng qua bộ hằng số này.

// Lý do biến động tồn kho ghi nhận trong lịch sử kho.
export const MOVEMENT_REASON = {
  OPENING: 'OPENING', // Tồn kho ban đầu khi tạo biến thể sản phẩm
  PURCHASE: 'PURCHASE', // Nhập hàng mới vào kho
  DAMAGED: 'DAMAGED', // Hàng hỏng, hết hạn hoặc thất thoát
  RETURN: 'RETURN', // Khách trả hàng ngoài luồng huỷ đơn hàng
  OTHER: 'OTHER', // Lý do khác (chi tiết ghi trong phần ghi chú)
  STOCKTAKE: 'STOCKTAKE', // Chênh lệch kiểm kê thực tế so với hệ thống
  SALE: 'SALE', // Xuất kho theo đơn hàng (COD hoặc đã xác nhận chuyển khoản)
  CANCEL_RESTOCK: 'CANCEL_RESTOCK', // Hoàn kho khi huỷ đơn hàng đã trừ tồn trước đó
} as const;

export type MovementReason = (typeof MOVEMENT_REASON)[keyof typeof MOVEMENT_REASON];

// Các lý do admin được phép chọn khi điều chỉnh tồn kho thủ công.
// SALE, CANCEL_RESTOCK và OPENING chỉ do hệ thống ghi để tránh sai lệch báo cáo đơn hàng.
export const ADJUST_REASONS = [
  MOVEMENT_REASON.PURCHASE,
  MOVEMENT_REASON.DAMAGED,
  MOVEMENT_REASON.RETURN,
  MOVEMENT_REASON.OTHER,
] as const;

// Phân loại thao tác biến động kho: điều chỉnh tăng/giảm (ADJUST) hoặc chốt số kiểm kê (STOCKTAKE).
export const STOCK_MOVEMENT_TYPE = {
  ADJUST: 'ADJUST',
  STOCKTAKE: 'STOCKTAKE',
} as const;

export default {
  MOVEMENT_REASON,
  ADJUST_REASONS,
  STOCK_MOVEMENT_TYPE,
};

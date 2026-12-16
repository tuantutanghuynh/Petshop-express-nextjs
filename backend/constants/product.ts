// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 1/8] Xem: docs/REBUILD_INDEX.md
// Định nghĩa các hằng số trạng thái sản phẩm và giới hạn số nguyên của cột PostgreSQL.
// Vì Product.status là String thường trong schema, mọi thao tác đọc/ghi phải đi qua các hằng số này.

// Trạng thái sản phẩm — giữ chữ thường để đồng nhất với BlogPost ('draft' / 'published') và tránh
// phải migrate dữ liệu cũ (khác với Order/Payment mới tạo dùng chữ HOA).
export const PRODUCT_STATUS = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
} as const;

export type ProductStatus = (typeof PRODUCT_STATUS)[keyof typeof PRODUCT_STATUS];

// Danh sách bất biến các giá trị trạng thái hợp lệ dùng cho validation.
export const PRODUCT_STATUS_VALUES = Object.freeze(Object.values(PRODUCT_STATUS));

// Giá trị lớn nhất mà cột `integer` 32-bit của PostgreSQL lưu được (giá tiền và tồn kho).
// Dùng để chặn sớm ở tầng validate, tránh trường hợp vượt `isInt` rồi crash INSERT với lỗi 500.
export const MAX_DB_INT = 2_147_483_647;

export default {
  PRODUCT_STATUS,
  PRODUCT_STATUS_VALUES,
  MAX_DB_INT,
};

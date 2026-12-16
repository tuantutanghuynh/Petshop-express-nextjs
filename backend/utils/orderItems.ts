// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 3/6] Xem: docs/REBUILD_INDEX.md
// Các hàm hỗ trợ xử lý danh sách dòng sản phẩm trong đơn hàng: chuẩn hoá thứ tự lock DB và lọc sản phẩm còn tồn tại.

// Sắp xếp các item theo thứ tự variantId thống nhất cho mọi luồng đơn hàng (checkout, confirm, cancel, expiry) để chống deadlock.
// Chủ đích so sánh trong JS vì PostgreSQL có thể sắp xếp chuỗi khác nhau tuỳ collation; cùng thứ tự lock giúp transaction xếp hàng tuần tự.
export function inLockOrder<T extends { variantId: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => ((a.variantId ?? '') < (b.variantId ?? '') ? -1 : 1));
}

// Kiểm tra dòng hàng vẫn còn đủ variant và product (trả về false nếu bị xoá xen giữa lúc Prisma truy vấn tách nhiều câu lệnh).
export function hasProduct(line: { variant: { product: unknown } | null }): boolean {
  return Boolean(line.variant?.product);
}

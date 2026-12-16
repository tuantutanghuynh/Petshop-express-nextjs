// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 3/8] Xem: docs/REBUILD_INDEX.md
// Service giữ trường Product.minPrice luôn khớp với giá biến thể thấp nhất
// (dùng làm khoá sắp xếp cho "price" / "-price").

import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

// Khoá dòng Product theo kiểu FOR UPDATE trước khi thêm, xoá hoặc đổi giá biến thể.
// Lý do cần khoá: nếu hai admin sửa giá hai biến thể của cùng một sản phẩm cùng lúc,
// mỗi bên sẽ tính MIN() khi chưa thấy thay đổi chưa commit của bên kia, khiến bên commit
// sau ghi đè giá thấp nhất sai. Khoá Product buộc các cập nhật biến thể chạy tuần tự
// trong cùng transaction (đã kiểm thử đồng thời ở test/db/catalog.search.test.ts).
export async function lockProduct(tx: Tx, productId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
}

// Tính lại và cập nhật Product.minPrice từ giá thấp nhất của các biến thể hiện có;
// luôn gọi ở cuối transaction sau khi đã lockProduct().
export async function refreshMinPrice(tx: Tx, productId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE "Product" p
    SET "minPrice" = (SELECT MIN(v."price") FROM "ProductVariant" v WHERE v."productId" = p."id")
    WHERE p."id" = ${productId}`;
}

// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 2/8] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích chuẩn hoá từ khoá tìm kiếm tiếng Việt không dấu, escape ký tự LIKE
// và tạo mệnh đề sắp xếp an toàn cho danh sách sản phẩm công khai.

import type { Prisma } from '@prisma/client';

// Chuyển tên sản phẩm hoặc từ khoá tìm kiếm sang dạng chữ thường không dấu (VD: "pate mèo" -> "pate meo").
// Ký tự "đ"/"Đ" không tách dấu bằng chuẩn NFD nên được thay thủ công. Kết quả lưu ở Product.searchName
// và phải khớp hoàn toàn với câu SQL backfill trong migration 20261019120000 (đã có test kiểm chứng).
export function toSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Danh sách kiểu sắp xếp hợp lệ cho GET /products; giá trị ngoài danh sách sẽ bị route trả 422.
export const PRODUCT_SORTS = ['-createdAt', 'price', '-price'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

// Chuyển tuỳ chọn sort công khai sang mảng orderBy của Prisma.
// Luôn dùng `id` làm tiêu chí phụ để thứ tự ổn định, tránh bản ghi bị nhảy giữa các trang.
export function productOrderBy(sort: ProductSort): Prisma.ProductOrderByWithRelationInput[] {
  switch (sort) {
    case 'price':
      return [{ minPrice: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }];
    case '-price':
      return [{ minPrice: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
    default:
      return [{ createdAt: 'desc' }, { id: 'desc' }];
  }
}

// Escape các ký tự đặc biệt (`\`, `%`, `_`) trước khi đưa vào `contains` của Prisma.
// Prisma biên dịch `contains` thành `LIKE '%value%'` không tự escape, nên dùng `\` (ký tự escape mặc định của PostgreSQL).
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

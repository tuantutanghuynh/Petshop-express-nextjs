// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 9/18] Xem: docs/REBUILD_INDEX.md
// Chuyển đổi tham số truy vấn `?page=&pageSize=` thành các giá trị số an toàn (page, take, skip)
// cho Prisma, dùng chung cho mọi API lấy danh sách.
//
// Các giá trị không phải số nguyên dương sẽ quay về mặc định; giá trị vượt ngưỡng tối đa sẽ bị giới hạn.
// Điều này tránh hai lỗi phổ biến:
//   - `pageSize` âm khiến Prisma đọc ngược danh sách từ cuối lên;
//   - `meta.page` trả lại nguyên giá trị sai từ query (0, -1, "abc") thay vì trang thực tế được phục vụ.

export type Pagination = {
  page: number;
  take: number;
  skip: number;
};

// Parse giá trị đầu vào thành số nguyên dương (>= 1); trả về fallback nếu không hợp lệ.
function positiveInt(raw: unknown, fallback: number): number {
  const n = typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

// Tính toán thông số phân trang hợp lệ và kẹp pageSize trong giới hạn maxPageSize.
// Giá trị `page` trả về là số trang thực tế được dùng, nên đưa trực tiếp vào `meta`.
export function parsePagination(
  query: { page?: unknown; pageSize?: unknown },
  defaultPageSize: number,
  maxPageSize: number,
): Pagination {
  const page = positiveInt(query.page, 1);
  const take = Math.min(positiveInt(query.pageSize, defaultPageSize), maxPageSize);

  return {
    page,
    take,
    skip: (page - 1) * take,
  };
}

export default parsePagination;

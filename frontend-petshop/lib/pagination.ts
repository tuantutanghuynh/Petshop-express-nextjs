// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Xử lý tham số phân trang ?page=N và tính tổng số trang cho các trang danh sách công khai.

const MAX_PAGE = 10_000;

// Phân tích tham số ?page=N từ query string.
// Chỉ chấp nhận số nguyên dương thuần để tránh trùng lặp nội dung SEO từ các URL như "0", "02", "1.5"
// hoặc tham số lặp lại (trả về null để trang gọi trả 404). Không truyền tham số thì mặc định trang 1.
export function parsePageParam(raw: string | string[] | undefined): number | null {
  if (raw === undefined) {
    return 1;
  }
  if (typeof raw !== 'string' || !/^[1-9]\d{0,4}$/.test(raw)) {
    return null;
  }

  const page = Number(raw);
  return page <= MAX_PAGE ? page : null;
}

// Tính tổng số trang dựa trên tổng số mục và kích thước mỗi trang (luôn tối thiểu 1 trang).
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

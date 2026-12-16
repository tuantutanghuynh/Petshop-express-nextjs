// [Giai đoạn 0 — Backend: Hạ tầng DB & Prisma Schema | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Chốt chặn an toàn cho các script ghi dữ liệu demo, ngăn chạy nhầm vào database production.
// Chuỗi kết nối production nằm ở backend/.env.supabase ngay cạnh bản local nên rất dễ copy nhầm;
// chỉ cho phép hostname khớp chính xác localhost hoặc 127.0.0.1 (chặn cả dạng localhost.evil.com).

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

// Kiểm tra DATABASE_URL bắt buộc phải trỏ tới database cục bộ, ném lỗi ngay nếu sai hoặc thiếu.
export function assertLocalDatabase(url: string | undefined): void {
  let host: string;
  try {
    host = new URL(url ?? '').hostname;
  } catch {
    throw new Error('Refusing to seed: DATABASE_URL is missing or not a valid URL.');
  }

  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to seed: DATABASE_URL must point at a local database (localhost / 127.0.0.1), got host "${host}".`,
    );
  }
}

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
// File cấu hình an toàn (test setup) chạy trước toàn bộ bộ test backend.
// Mục đích: ngăn tuyệt đối việc chạy test nhầm vào database thật (production/staging)
// gây mất dữ liệu, bằng cách chỉ cho phép chạy khi đang ở môi trường test cục bộ.

/**
 * Kiểm tra "cổng an toàn" cho kết nối database trước khi thực thi test.
 * Ngoài việc yêu cầu tên database chứa chữ "test", host bắt buộc phải là loopback
 * (127.0.0.1 hoặc localhost) để tránh trường hợp copy nhầm URL production tình cờ
 * có chứa chữ "test" trong tên vẫn vượt qua kiểm tra.
 */
function assertTestDatabase(): void {
  const url = process.env.DATABASE_URL ?? '';
  let dbName = '';
  let host = '';

  // Phân tích DATABASE_URL để lấy tên database (pathname) và địa chỉ máy chủ (hostname)
  try {
    const parsed = new URL(url);
    dbName = parsed.pathname;
    host = parsed.hostname;
  } catch {
    // Nếu URL sai định dạng hoặc rỗng, dbName giữ nguyên chuỗi rỗng và kiểm tra bên dưới sẽ chặn lại
  }

  const isLoopback = host === '127.0.0.1' || host === 'localhost';

  // Từ chối chạy ngay nếu thiếu bất kỳ điều kiện an toàn nào: NODE_ENV, tên DB hoặc host cục bộ
  if (process.env.NODE_ENV !== 'test' || !/test/i.test(dbName) || !isLoopback) {
    throw new Error(
      'Refusing to run: NODE_ENV must be "test" and DATABASE_URL must be a loopback database whose name contains "test".',
    );
  }
}

// Chạy kiểm tra ngay khi file setup được nạp bởi test runner
assertTestDatabase();

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 8/18] Xem: docs/REBUILD_INDEX.md
// Quản lý vòng đời tắt server an toàn (graceful shutdown) và theo dõi các tác vụ chạy nền.
// Tách riêng khỏi bin/www.ts để app.ts (và /health/ready) có thể đọc trạng thái mà không kéo theo entry point khởi chạy server.

// Cờ báo hiệu tiến trình đã nhận SIGTERM / SIGINT để /health/ready ngừng nhận traffic mới.
let shuttingDown = false;

// Đánh dấu server đang trong quá trình tắt.
export function markShuttingDown(): void {
  shuttingDown = true;
}

// Kiểm tra server có đang trong trạng thái chuẩn bị tắt hay không.
export function isShuttingDown(): boolean {
  return shuttingDown;
}

// Tập các background job (trong workers/) đang chạy để bin/www.ts chờ hoàn tất trước khi ngắt kết nối DB khi deploy.
const running = new Set<Promise<unknown>>();

// Đăng ký theo dõi một tác vụ chạy nền và tự động gỡ khỏi danh sách khi chạy xong (dù thành công hay lỗi).
export function trackJob<T>(job: Promise<T>): Promise<T> {
  running.add(job);
  const forget = () => running.delete(job);
  job.then(forget, forget);
  return job;
}

// Chờ toàn bộ các tác vụ nền đang chạy kết thúc trước khi đóng kết nối database.
export async function waitForJobs(): Promise<void> {
  await Promise.allSettled(running);
}

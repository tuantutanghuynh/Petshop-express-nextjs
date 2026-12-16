// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử cơ chế quản lý vòng đời tác vụ nền (`trackJob`, `waitForJobs` trong `utils/lifecycle`).
 * Lý do cần kiểm tra (audit F-6.1): khi deploy hoặc tắt server (graceful shutdown), có thể đang có
 * tác vụ nền chạy dở; server phải đợi tất cả tác vụ đang theo dõi hoàn tất (kể cả tác vụ bị lỗi)
 * trước khi ngắt kết nối cơ sở dữ liệu.
 */
import { describe, expect, it } from 'vitest';
import { trackJob, waitForJobs } from '../utils/lifecycle';

// Nhóm kiểm thử hàm waitForJobs trong quá trình chờ tác vụ nền kết thúc khi tắt server.
describe('waitForJobs', () => {
  // Bối cảnh: khởi chạy song song 2 tác vụ nền được theo dõi qua `trackJob`:
  // - tác vụ 'failing' chạy 10ms rồi ném lỗi (reject),
  // - tác vụ 'slow' chạy 60ms rồi hoàn thành bình thường (resolve).
  // Hành động: gọi `await waitForJobs()`.
  // Kỳ vọng: `waitForJobs()` không bị dừng sớm khi gặp tác vụ lỗi mà chờ đủ cả 2 tác vụ kết thúc theo đúng thứ tự ['failing', 'slow'].
  it('waits for the jobs still running, including one that fails', async () => {
    const done: string[] = [];

    // Helper tạo một Promise giả lập tác vụ nền tốn `ms` mili-giây và đăng ký vào bộ theo dõi `trackJob`.
    const job = (name: string, ms: number, fails = false) =>
      trackJob(
        new Promise<void>((resolve, reject) =>
          setTimeout(() => {
            done.push(name);
            if (fails) {
              reject(new Error(name));
            } else {
              resolve();
            }
          }, ms),
        ),
      );

    // Gắn .catch để tránh cảnh báo unhandled rejection từ tác vụ cố tình gây lỗi.
    const failing = job('failing', 10, true).catch(() => undefined);
    void job('slow', 60);

    // Đợi tất cả các tác vụ đang chạy hoàn tất rồi xác nhận cả 2 đều đã ghi nhận xong.
    await waitForJobs();
    await failing;

    expect(done).toEqual(['failing', 'slow']);
  });

  // Bối cảnh: không có tác vụ nền nào đang chạy.
  // Hành động: gọi `await waitForJobs()`.
  // Kỳ vọng: hàm trả về ngay lập tức mà không bị treo hay ném lỗi.
  it('returns at once when nothing is running', async () => {
    await waitForJobs();
  });
});

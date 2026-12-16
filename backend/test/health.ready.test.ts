// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử endpoint kiểm tra trạng thái sẵn sàng (`GET /health/ready`) khi server đang trong quá trình tắt (graceful shutdown).
 *
 * Lưu ý kiến trúc test:
 *  - Cờ `shuttingDown` dùng chung cho toàn bộ tiến trình Node.js, nên test này được tách riêng thành 1 file
 *    (Vitest chạy mỗi file trong worker riêng) để không làm hỏng trạng thái của các bộ test khác.
 *  - Endpoint phản hồi ngay trước khi gọi database nên không cần kết nối DB để chạy test này.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { markShuttingDown } from '../utils/lifecycle';

// Nhóm kiểm thử hành vi của `GET /health/ready` khi ứng dụng đã chuyển sang trạng thái đang tắt.
describe('GET /health/ready while shutting down', () => {
  // Bối cảnh: hệ thống đã gọi `markShuttingDown()` để báo hiệu chuẩn bị dừng server
  // → Hành động: gửi request `GET /health/ready`
  // → Kết quả mong đợi: trả về HTTP 503 và `{ status: 'shutting-down' }` để load balancer ngừng điều hướng traffic mới vào instance này.
  it('reports not ready so the load balancer stops sending traffic', async () => {
    // Chuyển cờ vòng đời của tiến trình sang trạng thái đang tắt
    markShuttingDown();

    // Gọi endpoint readiness check và xác nhận hệ thống báo 503
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'shutting-down' });
  });
});

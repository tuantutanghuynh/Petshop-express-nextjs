#!/usr/bin/env node
// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 17/18] Xem: docs/REBUILD_INDEX.md
// Điểm khởi chạy chính của HTTP server, các tác vụ nền định kỳ và quy trình tắt server an toàn.

import app from '../app';
import { assertProductionConfig, port } from '../config/env';
import prisma from '../services/prisma';
import { isShuttingDown, markShuttingDown, waitForJobs } from '../utils/lifecycle';
import { logger } from '../utils/logger';
import { startExpiredOrderSweeper } from '../workers/releaseExpiredOrders';
import { startRefreshTokenPruning } from '../workers/pruneRefreshTokens';
import { startPendingSubscriberPurge } from '../workers/purgePendingSubscribers';
import { startNewsletterSender } from '../workers/sendNewsletters';
import { startReviewImageCleanup } from '../workers/cleanupReviewImages';

// Thời gian chờ tối đa (15 giây) để các request và job đang chạy hoàn tất trước khi buộc thoát.
const SHUTDOWN_GRACE_MS = 15_000;

// [Giai đoạn 13 — Hardening] Trên production, từ chối khởi động nếu thiếu biến môi trường bắt buộc (in rõ tên biến thiếu).
assertProductionConfig();

// [Giai đoạn 1 — Khung Express] Mở cổng HTTP server.
const server = app.listen(port, () => {
  logger.info({ port }, `Server đang chạy tại http://localhost:${port}`);
});

// Khởi chạy các background worker ngay trong web process (thêm dần theo từng giai đoạn;
// worker xử lý đơn dùng conditional UPDATE nên vẫn an toàn nếu mở rộng nhiều instance).
const sweeper = startExpiredOrderSweeper(); // [Giai đoạn 5] Hủy đơn chuyển khoản quá hạn 24h
const newsletterPurge = startPendingSubscriberPurge(); // [Giai đoạn 6D] Xóa đăng ký bản tin PENDING > 7 ngày
const newsletterSender = startNewsletterSender(); // [Giai đoạn 6D] Gửi chiến dịch bản tin theo lô
const tokenPruning = startRefreshTokenPruning(); // [Giai đoạn 2] Dọn refresh token hết hạn > 30 ngày
const reviewImageCleanup = startReviewImageCleanup(); // [Giai đoạn 6C] Dọn ảnh đánh giá mồ côi (chỉ production)

// [Giai đoạn 1 — Khung Express] Xử lý tắt server an toàn khi nhận SIGTERM (deploy dừng instance) hoặc SIGINT (Ctrl+C):
// chuyển /health/ready sang 503, dừng mọi lịch chạy worker, ngừng nhận kết nối mới,
// đợi các request và job đang chạy hoàn tất rồi mới đóng kết nối DB.
// Nếu quá thời gian chờ và buộc thoát, Postgres sẽ tự rollback mọi transaction đang dở dang.
function shutdown(signal: string): void {
  if (isShuttingDown()) {
    return;
  }

  markShuttingDown();
  logger.info({ signal }, `${signal}: stopping — finishing in-flight requests`);

  // Dừng tất cả các interval worker để không phát sinh tác vụ nền mới.
  clearInterval(sweeper);
  clearInterval(newsletterPurge);
  clearInterval(newsletterSender);
  clearInterval(tokenPruning);

  if (reviewImageCleanup) {
    clearInterval(reviewImageCleanup);
  }

  // Đóng HTTP server (ngừng nhận kết nối mới, chờ request hiện tại xong) rồi giải phóng kết nối DB.
  server.close((err) => {
    if (err) {
      logger.error({ err }, 'Closing the HTTP server failed');
    }

    waitForJobs()
      .then(() => prisma.$disconnect())
      .finally(() => process.exit(err ? 1 : 0));
  });

  // Bộ đếm dự phòng: nếu vẫn còn request/job treo quá thời gian cho phép thì buộc thoát.
  setTimeout(() => {
    logger.error(
      `Requests or jobs still running after ${SHUTDOWN_GRACE_MS / 1000} s — exiting`,
    );
    process.exit(1);
  }, SHUTDOWN_GRACE_MS).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

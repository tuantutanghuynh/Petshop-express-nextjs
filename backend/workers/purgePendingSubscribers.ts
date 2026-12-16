// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Worker chạy nền xoá các đăng ký nhận bản tin chưa xác nhận quá 7 ngày (spec 2026-11-07),
// đảm bảo không lưu giữ địa chỉ email của người chưa đồng ý đăng ký.

import { purgePending } from '../services/newsletter.service';
import { trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';

// Chạy mỗi giờ là đủ vì thời hạn chờ xác nhận được tính theo ngày.
const PURGE_INTERVAL_MINUTES = 60;

// Khởi chạy lịch dọn đăng ký newsletter chờ xác nhận theo cùng mẫu với startExpiredOrderSweeper:
// lỗi được ghi log thay vì ném ra ngoài timer (tránh làm sập tiến trình) và gọi unref() để script có thể thoát.
export function startPendingSubscriberPurge(): NodeJS.Timeout {
  const run = () => {
    trackJob(purgePending())
      .then((n) => {
        if (n > 0) {
          logger.info({ purged: n }, `[newsletter] Đã xoá ${n} đăng ký chưa xác nhận`);
        }
      })
      .catch((err: Error) =>
        logger.error({ err }, '[newsletter] Lỗi khi xoá đăng ký chưa xác nhận'),
      );
  };

  // Chạy ngay lúc khởi động rồi lặp lại mỗi 60 phút.
  run();
  const timer = setInterval(run, PURGE_INTERVAL_MINUTES * 60 * 1000);
  timer.unref();

  return timer;
}

export default { startPendingSubscriberPurge };

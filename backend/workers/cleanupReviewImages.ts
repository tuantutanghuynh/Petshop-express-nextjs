// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Worker chạy nền định kỳ mỗi ngày một lần để xoá ảnh đánh giá mồ côi trên Cloudinary (ADR-028).
//
// Chỉ kích hoạt ở môi trường production: môi trường dev dùng DB riêng nhưng thường trỏ chung tài khoản
// và thư mục Cloudinary, nên nếu chạy ở dev thì mọi ảnh trên site thật sẽ bị hiểu nhầm là không dùng và bị xoá.

import { isProduction } from '../config/env';
import {
  cleanupReviewImages,
  isCloudinaryConfigured,
} from '../services/reviewImageCleanup.service';
import { trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';

const CLEANUP_INTERVAL_HOURS = 24;

// Khởi chạy lịch dọn ảnh đánh giá định kỳ; trả về null nếu không phải production hoặc chưa cấu hình Cloudinary.
// Lỗi chỉ được ghi log (không ném ra ngoài timer) và dùng unref() để tiến trình/script có thể thoát tự nhiên.
export function startReviewImageCleanup(): NodeJS.Timeout | null {
  if (!isProduction || !isCloudinaryConfigured()) {
    return null;
  }

  const run = () => {
    trackJob(cleanupReviewImages())
      .then((r) =>
        logger.info(r, `[reviews] Dọn ảnh đánh giá: quét ${r.scanned}, xoá ${r.deleted}`),
      )
      .catch((err: Error) =>
        logger.error(
          { errorName: err.name, message: err.message },
          '[reviews] Lỗi khi dọn ảnh đánh giá',
        ),
      );
  };

  // Chạy ngay một lần lúc khởi động rồi lặp lại mỗi 24 giờ.
  run();
  const timer = setInterval(run, CLEANUP_INTERVAL_HOURS * 60 * 60 * 1000);
  timer.unref();

  return timer;
}

export default { startReviewImageCleanup };

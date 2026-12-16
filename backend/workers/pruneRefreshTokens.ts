// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 10/10] Xem: docs/REBUILD_INDEX.md
// Worker chạy nền định kỳ xoá các bản ghi RefreshToken đã hết hạn lâu ngày để bảng không phình to.
//
// Token đã dùng hoặc hết hạn vẫn được giữ lại thêm một thời gian (30 ngày) vì nếu có kẻ tái sử dụng
// token cũ, hệ thống cần nhận diện được hành vi đánh cắp để đóng toàn bộ phiên (services/token.service.ts).

import prisma from '../services/prisma';
import { trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';

const KEPT_DAYS_AFTER_EXPIRY = 30;
const PRUNE_INTERVAL_HOURS = 24;
const HOUR = 60 * 60 * 1000;

// Xoá toàn bộ refresh token đã hết hạn quá KEPT_DAYS_AFTER_EXPIRY ngày so với mốc `now`.
export async function pruneRefreshTokens(now = new Date()): Promise<number> {
  const { count } = await prisma.refreshToken.deleteMany({
    where: {
      expiresAt: {
        lt: new Date(now.getTime() - KEPT_DAYS_AFTER_EXPIRY * 24 * HOUR),
      },
    },
  });

  return count;
}

// Khởi chạy lịch dọn refresh token hết hạn mỗi 24 giờ.
// Lỗi được ghi log (không ném ra khỏi timer để tránh sập tiến trình) và gọi unref() để script có thể thoát.
export function startRefreshTokenPruning(): NodeJS.Timeout {
  const run = () => {
    trackJob(pruneRefreshTokens())
      .then((n) => {
        if (n > 0) {
          logger.info({ pruned: n }, `[sessions] Đã xoá ${n} refresh token hết hạn`);
        }
      })
      .catch((err: Error) =>
        logger.error({ err }, '[sessions] Lỗi khi xoá refresh token hết hạn'),
      );
  };

  // Chạy ngay khi khởi động server rồi lặp lại định kỳ mỗi ngày.
  run();
  const timer = setInterval(run, PRUNE_INTERVAL_HOURS * HOUR);
  timer.unref();

  return timer;
}

export default { pruneRefreshTokens, startRefreshTokenPruning };

import prisma from '../services/prisma';
import { trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';

// Every sign-in and every refresh adds a row to RefreshToken and nothing removed them. A token is
// useless once expired, but a spent one still tells us something: presenting it again means somebody
// kept a copy, and closes every session (services/token.service.ts). So rows stay for a while after
// they expire. Same shape as the other workers: errors are logged, never thrown out of the timer, and
// unref() lets scripts exit.
const KEPT_DAYS_AFTER_EXPIRY = 30;
const PRUNE_INTERVAL_HOURS = 24;
const HOUR = 60 * 60 * 1000;

export async function pruneRefreshTokens(now = new Date()): Promise<number> {
  const { count } = await prisma.refreshToken.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - KEPT_DAYS_AFTER_EXPIRY * 24 * HOUR) } },
  });
  return count;
}

export function startRefreshTokenPruning(): NodeJS.Timeout {
  const run = () => {
    trackJob(pruneRefreshTokens())
      .then((n) => {
        if (n > 0) logger.info({ pruned: n }, `[sessions] Đã xoá ${n} refresh token hết hạn`);
      })
      .catch((err: Error) => logger.error({ err }, '[sessions] Lỗi khi xoá refresh token hết hạn'));
  };
  run();
  const timer = setInterval(run, PRUNE_INTERVAL_HOURS * HOUR);
  timer.unref();
  return timer;
}

export default { pruneRefreshTokens, startRefreshTokenPruning };

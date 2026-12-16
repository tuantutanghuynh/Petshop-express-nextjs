// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Worker chạy định kỳ để gửi các chiến dịch bản tin (newsletter) đã lên lịch
// theo spec 2026-11-10 và ADR-025.

import { SEND_TICK_SECONDS } from '../constants/newsletter';
import { runNewsletterTick } from '../services/newsletterSend.service';
import { trackJob } from '../utils/lifecycle';
import { logger } from '../utils/logger';

// Khởi chạy bộ hẹn giờ gửi bản tin định kỳ (mặc định mỗi phút) và trả về timer để có thể dừng.
// Trên Render Free, tiến trình sẽ ngủ khi rảnh và được pinger đánh thức; các chiến dịch quá hạn
// sẽ được gửi ngay ở lượt chạy đầu tiên sau khi thức dậy.
//
// Lỗi luôn được ghi log thay vì ném ra ngoài timer (tránh làm sập tiến trình Node), đồng thời
// gọi `unref()` để không giữ tiến trình khi script cần thoát. Cờ `running` giúp bỏ qua lượt mới
// nếu máy chủ SMTP chậm khiến lượt trước chưa xong, tránh chạy chồng chéo gây lãng phí.
export function startNewsletterSender(): NodeJS.Timeout {
  let running = false;

  const run = () => {
    // Bỏ qua lượt này nếu lượt gửi trước vẫn đang chạy
    if (running) {
      return;
    }

    running = true;
    trackJob(runNewsletterTick())
      .then((r) => {
        if (r.claimed || r.sent || r.failed || r.finished) {
          logger.info(
            r,
            `[newsletter] Bản tin: bắt đầu ${r.claimed}, đã gửi ${r.sent}, lỗi ${r.failed}, xong ${r.finished}`,
          );
        }
      })
      .catch((err: Error) =>
        logger.error({ err }, '[newsletter] Lỗi khi gửi bản tin'),
      )
      .finally(() => {
        running = false;
      });
  };

  run();
  const timer = setInterval(run, SEND_TICK_SECONDS * 1000);
  timer.unref();
  return timer;
}

export default { startNewsletterSender };

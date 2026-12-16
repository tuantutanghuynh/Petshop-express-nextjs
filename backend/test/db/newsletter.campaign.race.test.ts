// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * File test điều kiện tranh chấp (Race Condition) cho luồng gửi chiến dịch bản tin
 * (theo skill: transaction-race-test).
 *
 * Mục tiêu kiểm thử:
 * - Xác minh độ an toàn khi nhiều worker chạy đồng thời (`runNewsletterTick`) cùng tranh giành
 *   nhận chiến dịch đến hạn, tạo danh sách người nhận (snapshot) và gửi email qua SMTP.
 * - Xác minh tính nhất quán khi quản trị viên bấm dừng chiến dịch (CANCELLED) ngay lúc một batch
 *   đang gửi dở hoặc ngay thời điểm worker vừa bắt đầu nhận chiến dịch.
 *
 * BẢNG KIỂM KÊ CÁC ĐƯỜNG GHI DỮ LIỆU (WRITE-PATH INVENTORY):
 * | Đường ghi dữ liệu                  | File:hàm                                      | Rủi ro | Cơ chế bảo vệ                             |
 * |------------------------------------|-----------------------------------------------|--------|-------------------------------------------|
 * | Nhận chiến dịch đến hạn + snapshot | newsletterSend.service.ts:claimDueCampaigns   | CAO    | UPDATE có điều kiện trong $transaction ✔  |
 * | Giành 1 bản ghi delivery để gửi    | newsletterSend.service.ts:sendBatch (raw SQL) | CAO    | UPDATE có điều kiện … FROM campaign ✔     |
 * | Đánh dấu sent/failed + bộ đếm      | newsletterSend.service.ts:sendBatch           | TB     | UPDATE có điều kiện + increment trong tx ✔|
 * | Đóng chiến dịch đã gửi hết         | newsletterSend.service.ts:finishCampaigns     | TB     | 1 lệnh UPDATE … NOT EXISTS ✔              |
 * | Gửi email tới máy chủ SMTP         | sendBatch                                     | CAO    | Thực hiện ngoài transaction ✔ (không khóa)|
 *
 * CÁC BẤT BIẾN BẮT BUỘC (INVARIANTS — luôn kiểm tra trực tiếp từ bảng DB / log mail, không tin giá trị trả về):
 * - N1: Mỗi người đăng ký nhận tối đa 1 email cho mỗi chiến dịch (không trùng địa chỉ nhận).
 * - N2: Snapshot chỉ được tạo đúng 1 lần: số dòng delivery = recipientCount = tổng subscriber đã xác nhận.
 * - N3: sentCount = số delivery ở trạng thái SENT = tổng số email thực tế đã đưa tới SMTP.
 * - N4: Sau khi chiến dịch bị dừng (CANCELLED), không có thêm delivery nào được giành để gửi nữa.
 * - N5: Không có tick nào ném ra lỗi (ví dụ lỗi trùng khóa P2002 sẽ chứng tỏ 2 worker cùng tạo snapshot).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { NEWSLETTER_CONSENT_TEXT } from '../../constants/newsletter';
import { setMailTransportForTests, type MailMessage } from '../../services/email.service';
import { runNewsletterTick } from '../../services/newsletterSend.service';
import prisma from '../../services/prisma';
import { ITER, runConcurrently } from './helpers/concurrency';
import { countRows } from './helpers/db';

// Mốc thời gian cố định dùng làm "hiện tại" cho các lần chạy tick trong bài test.
const NOW = new Date('2026-11-10T01:00:00.000Z');
// Số lượng người đăng ký mặc định để tăng xác suất đan xen giữa nhiều worker.
const SUBSCRIBERS = 30;

// Helper khởi tạo dữ liệu mẫu: tạo `n` người đăng ký đã xác nhận (CONFIRMED)
// và 1 chiến dịch SCHEDULED có giờ hẹn trước `NOW` 1 phút (đã đến hạn gửi).
async function seed(n = SUBSCRIBERS) {
  await prisma.newsletterSubscriber.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      email: `r${i}@example.com`,
      status: 'CONFIRMED' as const,
      consentText: NEWSLETTER_CONSENT_TEXT,
      consentAt: NOW,
      confirmedAt: NOW,
    })),
  });
  return prisma.newsletterCampaign.create({
    data: {
      subject: 'Race',
      content: 'x',
      status: 'SCHEDULED',
      scheduledAt: new Date(NOW.getTime() - 60_000),
    },
  });
}

// Mock SMTP transport cố tình nhường event loop (`setImmediate`) ở mỗi lần gửi mail.
// Nhờ độ trễ nhỏ này, truy vấn DB của các worker khác sẽ thực sự chạy xen kẽ trong lúc đang gửi SMTP,
// giúp dễ dàng phơi bày lỗi race condition nếu có.
function slowMail(onSend?: (m: MailMessage) => Promise<void>) {
  const sent: MailMessage[] = [];
  setMailTransportForTests({
    sendMail: async (m) => {
      await new Promise((r) => setImmediate(r));
      await onSend?.(m);
      sent.push(m);
    },
  });
  return sent;
}

// Khôi phục transport gửi mail về mặc định sau mỗi test.
afterEach(() => setMailTransportForTests(null));

// Nhóm test mức L3: Nhiều worker đồng loạt kích hoạt tick tại cùng một thời điểm.
describe('L3: several workers tick at the same moment', () => {
  for (let i = 0; i < ITER; i++) {
    // Bối cảnh: Có 30 subscriber hợp lệ và 1 chiến dịch đã đến hạn gửi.
    // Hành động: Chạy song song 10 worker `runNewsletterTick` cùng lúc, sau đó chạy thêm 3 tick kế tiếp để vét phần còn lại (nếu có).
    // Kỳ vọng: Không worker nào báo lỗi (N5); đủ 30 email được gửi và không trùng người nhận (N1);
    // chiến dịch kết thúc ở SENT với recipientCount = sentCount = số dòng delivery SENT = 30 (N2, N3).
    it(`10 parallel ticks send each email exactly once — run ${i + 1}`, async () => {
      // Chuẩn bị dữ liệu và gắn mock gửi mail chậm để các worker đan xen nhau.
      const c = await seed();
      const sent = slowMail();

      // Chạy đồng thời 10 worker cùng một thời điểm và kiểm tra không có lỗi nào xảy ra (bất biến N5).
      const { errors } = await runConcurrently(10, () =>
        runNewsletterTick(NOW, { dailyLimit: 1000, batchSize: 50 }),
      );
      expect(errors).toEqual([]); // N5

      // Chạy thêm các tick kế tiếp để gửi nốt những bản ghi chưa được giành (nếu một số worker bị trượt claim ở lượt đầu).
      for (let t = 1; t <= 3; t++)
        await runNewsletterTick(new Date(NOW.getTime() + t * 60_000), {
          dailyLimit: 1000,
          batchSize: 50,
        });

      // Kiểm tra danh sách email thực tế đã gửi: không trùng địa chỉ (N1) và đủ số lượng subscriber.
      const to = sent.map((m) => m.to);
      expect(new Set(to).size).toBe(to.length); // N1
      expect(to).toHaveLength(SUBSCRIBERS);

      // Kiểm tra trạng thái và các bộ đếm trong bảng NewsletterCampaign và NewsletterDelivery (N2, N3).
      const after = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: c.id } });
      expect(after).toMatchObject({
        status: 'SENT',
        recipientCount: SUBSCRIBERS,
        sentCount: SUBSCRIBERS,
        failedCount: 0,
      }); // N2, N3
      expect(await countRows('NewsletterDelivery', `"campaignId" = $1`, [c.id])).toBe(
        SUBSCRIBERS,
      ); // N2
      expect(
        await countRows('NewsletterDelivery', `"campaignId" = $1 AND status = 'SENT'`, [c.id]),
      ).toBe(SUBSCRIBERS); // N3
    });
  }
});

// Nhóm test mức L2: Dừng (CANCELLED) chiến dịch ngay khi một batch đang trên đường gửi.
describe('L2: a stop while a batch is in flight', () => {
  for (let i = 0; i < ITER; i++) {
    // Bối cảnh: Có 5 subscriber và chiến dịch bắt đầu gửi batch đầu tiên.
    // Hành động: Ngay trong callback gửi email đầu tiên tới SMTP, cập nhật chiến dịch thành CANCELLED;
    // sau đó chạy thêm 1 tick nữa ở phút tiếp theo.
    // Kỳ vọng: Chỉ email đầu tiên (đã giành trước khi dừng) hoàn tất gửi; 4 bản ghi còn lại không bị giành thêm (N4);
    // chiến dịch giữ trạng thái CANCELLED với sentCount = 1.
    it(`cancelling during the first email claims nothing after it — run ${i + 1}`, async () => {
      // Chuẩn bị 5 subscriber và cờ đánh dấu để chỉ thực hiện lệnh hủy đúng 1 lần.
      const c = await seed(5);
      let stopped = false;

      // Lệnh dừng xảy ra đúng lúc email đầu tiên đang gửi tới SMTP: email đó hoàn tất bình thường,
      // nhưng toàn bộ các email còn lại trong batch phải mất quyền claim vì chiến dịch không còn SENDING.
      const sent = slowMail(async () => {
        if (stopped) {
          return;
        }
        stopped = true;
        const { count } = await prisma.newsletterCampaign.updateMany({
          where: { id: c.id, status: 'SENDING' },
          data: { status: 'CANCELLED', finishedAt: NOW },
        });
        expect(count).toBe(1);
      });

      // Chạy tick đầu tiên (bị hủy giữa chừng) và tick thứ hai (phải bỏ qua chiến dịch đã hủy).
      await runNewsletterTick(NOW, { dailyLimit: 1000, batchSize: 50 });
      await runNewsletterTick(new Date(NOW.getTime() + 60_000), {
        dailyLimit: 1000,
        batchSize: 50,
      });

      // Kiểm tra bất biến N4: tổng cộng chỉ có đúng 1 email được gửi và 1 bản ghi delivery được xử lý.
      expect(sent).toHaveLength(1); // N4
      expect(
        await countRows(
          'NewsletterDelivery',
          `"campaignId" = $1 AND status IN ('SENDING', 'SENT')`,
          [c.id],
        ),
      ).toBe(1);
      const after = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: c.id } });
      expect(after).toMatchObject({ status: 'CANCELLED', sentCount: 1 });
    });
  }
});

// Nhóm test mức L2: Lệnh dừng chiến dịch chạy đua trực tiếp với quá trình worker nhận chiến dịch đến hạn.
describe('L2: a stop racing the claim of a due campaign', () => {
  for (let i = 0; i < ITER; i++) {
    // Bối cảnh: Có 5 subscriber và chiến dịch SCHEDULED đã đến hạn gửi.
    // Hành động: Dùng `Promise.all` cho `runNewsletterTick` chạy song song cùng lệnh cập nhật CANCELLED.
    // Kỳ vọng: Hoặc bị hủy trước khi tạo snapshot (0 delivery), hoặc tạo đủ snapshot (5 delivery) rồi dừng (CANCELLED),
    // hoặc tick chạy xong toàn bộ trước khi lệnh dừng kịp thấy (SENT, 5 email) — không bao giờ tạo snapshot dở dang;
    // và `sentCount` luôn khớp số email thực gửi (N3).
    it(`either the campaign never starts, or it starts and is stopped — never both, never half — run ${i + 1}`, async () => {
      // Chuẩn bị dữ liệu và định nghĩa hàm dừng chiến dịch (chỉ dừng nếu đang SCHEDULED hoặc SENDING).
      const c = await seed(5);
      const sent = slowMail();
      const stop = () =>
        prisma.newsletterCampaign.updateMany({
          where: { id: c.id, status: { in: ['SCHEDULED', 'SENDING'] } },
          data: { status: 'CANCELLED', finishedAt: NOW },
        });

      // Chạy đua trực tiếp giữa worker xử lý tick và thao tác hủy chiến dịch bằng Promise.all.
      const [, stopResult] = await Promise.all([
        runNewsletterTick(NOW, { dailyLimit: 1000, batchSize: 50 }),
        stop(),
      ]);

      // Đọc lại trạng thái cuối cùng từ DB để kiểm tra tính toàn vẹn.
      const after = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: c.id } });
      const deliveries = await countRows('NewsletterDelivery', `"campaignId" = $1`, [c.id]);

      if (stopResult.count === 1) {
        // Trường hợp lệnh dừng thành công: hoặc worker kịp snapshot đủ 5 người trước khi dừng,
        // hoặc bị dừng trước khi kịp khởi chạy nên có 0 delivery (không bao giờ có số lẻ nửa vời).
        expect(after.status).toBe('CANCELLED');
        expect([0, 5]).toContain(deliveries);
        expect(after.recipientCount).toBe(deliveries);
      } else {
        // Trường hợp worker đã gửi xong toàn bộ chiến dịch (SENT) trước khi câu lệnh dừng kịp chạy.
        expect(after.status).toBe('SENT');
        expect(sent).toHaveLength(5);
      }

      // Kiểm tra bất biến N3: bộ đếm sentCount trong DB phải khớp chính xác số email thực sự đã đưa tới SMTP.
      expect(after.sentCount).toBe(sent.length); // N3
    });
  }
});

// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import crypto from 'crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { siteUrl } from '../../config/env';
import { NEWSLETTER_CONSENT_TEXT } from '../../constants/newsletter';
import { setMailTransportForTests, type MailMessage } from '../../services/email.service';
import { cancelCampaign } from '../../services/newsletterCampaign.service';
import { runNewsletterTick } from '../../services/newsletterSend.service';
import prisma from '../../services/prisma';
import { createAdmin, createBrand, createProduct } from './helpers/factories';

/**
 * Kiểm thử worker gửi chiến dịch bản tin (newsletter sending worker — spec 2026-11-10):
 * - Nhận (claim) các chiến dịch đến hạn và chốt danh sách người đăng ký đã xác nhận (snapshot).
 * - Gửi email theo từng lô (batch) tuân thủ giới hạn gửi trong ngày (24 giờ gần nhất).
 * - Thử lại lỗi tạm thời, dừng khi gặp lỗi vĩnh viễn, giải phóng lượt gửi bị treo và xử lý hủy chiến dịch.
 * - Bỏ qua người hủy đăng ký giữa chừng, chống ghi đè khi claim hết hạn, và xóa dữ liệu người nhận sau 90 ngày.
 */

// Mốc thời gian cố định dùng làm đồng hồ giả lập cho mọi test trong file.
const NOW = new Date('2026-11-10T01:00:00.000Z');
// Tạo mốc thời gian lệch `n` phút so với NOW (âm là quá khứ, dương là tương lai).
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
// Cấu hình giới hạn mặc định khi chạy một tick gửi bản tin.
const LIMITS = { dailyLimit: 300, batchSize: 20 };
// Hàm băm SHA-256 để đối chiếu token hủy đăng ký trong email với hash lưu trong DB.
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/**
 * Gắn transport gửi mail giả lập để ghi lại danh sách email đã gửi thành công.
 * Có thể truyền callback `fail(message, callCount)` để giả lập lỗi SMTP ở những lần gọi cụ thể.
 */
function captureMail(fail?: (m: MailMessage, n: number) => Error | null) {
  const sent: MailMessage[] = [];
  let calls = 0;

  setMailTransportForTests({
    sendMail: async (m) => {
      calls += 1;
      const err = fail?.(m, calls);
      if (err) {
        throw err;
      }
      sent.push(m);
    },
  });

  return sent;
}

// Khôi phục transport email về trạng thái mặc định sau mỗi test case.
afterEach(() => setMailTransportForTests(null));

/**
 * Tạo nhanh `n` người đăng ký bản tin trong DB với trạng thái và tiền tố email chỉ định.
 */
async function subscribers(
  n: number,
  status: 'CONFIRMED' | 'PENDING' | 'UNSUBSCRIBED' = 'CONFIRMED',
  prefix = 's',
) {
  const rows = Array.from({ length: n }, (_, i) => ({
    email: `${prefix}${i}@example.com`,
    status,
    consentText: NEWSLETTER_CONSENT_TEXT,
    consentAt: NOW,
    confirmedAt: status === 'CONFIRMED' ? NOW : null,
  }));
  await prisma.newsletterSubscriber.createMany({ data: rows });
}

// Tạo nhanh một chiến dịch bản tin mặc định ở trạng thái SCHEDULED và đã đến giờ gửi (trước NOW 1 phút).
const campaign = (
  data: Partial<{
    status: 'DRAFT' | 'SCHEDULED' | 'SENDING';
    scheduledAt: Date;
    featured: object[];
    isAdvertising: boolean;
  }> = {},
) =>
  prisma.newsletterCampaign.create({
    data: {
      subject: 'Mẹo tháng 11',
      preheader: 'Xem trước',
      content: '## Chào\n\nNội dung.',
      status: 'SCHEDULED',
      scheduledAt: minutes(-1),
      ...data,
    },
  });

// Tải lại bản ghi chiến dịch mới nhất từ DB để kiểm tra trạng thái và các bộ đếm.
const reload = (id: string) => prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } });

// Lấy toàn bộ bản ghi delivery của một chiến dịch, sắp xếp tăng dần theo email để dễ so sánh.
const deliveries = (campaignId: string) =>
  prisma.newsletterDelivery.findMany({
    where: { campaignId },
    orderBy: { email: 'asc' },
  });

// Nhóm kịch bản kiểm thử việc worker nhận (claim) chiến dịch đến hạn và chốt danh sách người nhận.
describe('claiming a campaign', () => {
  // Bối cảnh: 3 người CONFIRMED, 2 người PENDING, 1 người UNSUBSCRIBED và 1 chiến dịch đã đến giờ gửi.
  // Hành động: chạy một tick của worker.
  // Kết quả mong đợi: chỉ 3 người CONFIRMED nhận được email, chiến dịch chuyển sang SENT với đầy đủ thống kê
  // và mốc thời gian, đồng thời mọi bản ghi delivery đều ở trạng thái SENT và có unsubscribeTokenHash.
  it('sends a due campaign only to confirmed subscribers, then marks it SENT', async () => {
    // Chuẩn bị dữ liệu người đăng ký ở các trạng thái khác nhau và chiến dịch đến hạn.
    await subscribers(3);
    await subscribers(2, 'PENDING', 'p');
    await subscribers(1, 'UNSUBSCRIBED', 'u');
    const sent = captureMail();
    const c = await campaign();

    // Chạy worker xử lý chiến dịch.
    await runNewsletterTick(NOW, LIMITS);

    // Kiểm tra danh sách người nhận, trạng thái chiến dịch và bảng delivery.
    expect(sent.map((m) => m.to).sort()).toEqual([
      's0@example.com',
      's1@example.com',
      's2@example.com',
    ]);
    const after = await reload(c.id);
    expect(after).toMatchObject({
      status: 'SENT',
      recipientCount: 3,
      sentCount: 3,
      failedCount: 0,
    });
    expect(after.startedAt).toEqual(NOW);
    expect(after.finishedAt).toEqual(NOW);
    expect(
      (await deliveries(c.id)).every((d) => d.status === 'SENT' && d.unsubscribeTokenHash),
    ).toBe(true);
  });

  // Bối cảnh: 1 chiến dịch bản nháp (DRAFT, dù lịch ở quá khứ) và 1 chiến dịch SCHEDULED ở tương lai (+5 phút).
  // Hành động: chạy tick tại thời điểm NOW.
  // Kết quả mong đợi: không gửi email nào và cả hai chiến dịch giữ nguyên trạng thái ban đầu.
  it('leaves drafts and campaigns scheduled later alone', async () => {
    await subscribers(1);
    const sent = captureMail();
    const draft = await campaign({ status: 'DRAFT', scheduledAt: minutes(-5) });
    const later = await campaign({ scheduledAt: minutes(5) });

    await runNewsletterTick(NOW, LIMITS);

    expect(sent).toHaveLength(0);
    expect((await reload(draft.id)).status).toBe('DRAFT');
    expect((await reload(later.id)).status).toBe('SCHEDULED');
  });

  // Bối cảnh: không có người đăng ký nào trong DB nhưng có 1 chiến dịch đã đến hạn gửi.
  // Hành động: chạy tick.
  // Kết quả mong đợi: chiến dịch vẫn hoàn tất sạch sẽ với status SENT và recipientCount bằng 0.
  it('finishes a campaign with nobody to send to', async () => {
    captureMail();
    const c = await campaign();

    await runNewsletterTick(NOW, LIMITS);

    expect(await reload(c.id)).toMatchObject({ status: 'SENT', recipientCount: 0 });
  });

  // Bối cảnh: có 2 người đăng ký trước khi chiến dịch chạy; sau khi gửi lô đầu (batchSize = 1),
  // có thêm 1 người mới (`late0`) đăng ký xác nhận.
  // Hành động: chạy tick tiếp theo để gửi nốt chiến dịch.
  // Kết quả mong đợi: người đăng ký muộn không nhận email vì danh sách người nhận đã được snapshot lúc bắt đầu.
  it('does not send to someone who subscribes after the campaign started', async () => {
    await subscribers(2);
    const sent = captureMail();
    const c = await campaign();

    // Tick 1: nhận chiến dịch, snapshot 2 người hiện có và gửi 1 người đầu tiên.
    await runNewsletterTick(NOW, { dailyLimit: 300, batchSize: 1 });

    // Người dùng mới đăng ký sau khi chiến dịch đã bắt đầu.
    await subscribers(1, 'CONFIRMED', 'late');

    // Tick 2: gửi nốt phần còn lại trong snapshot ban đầu.
    await runNewsletterTick(minutes(1), LIMITS);

    expect(sent.map((m) => m.to)).not.toContain('late0@example.com');
    expect((await reload(c.id)).status).toBe('SENT');
  });
});

// Nhóm kịch bản kiểm thử nội dung email gửi ra: tiêu đề, liên kết hủy đăng ký, header và nội dung nổi bật.
describe('the email', () => {
  // Bối cảnh: 1 người đăng ký và 1 chiến dịch quảng cáo (mặc định).
  // Hành động: chạy tick để tạo và gửi email.
  // Kết quả mong đợi: tiêu đề có tiền tố `[QC]`, nội dung text chứa link hủy đăng ký có token 64 ký tự hex
  // khớp SHA-256 với `unsubscribeTokenHash` lưu trong DB, và header `List-Unsubscribe` chứa đúng link đó.
  it('carries a personal unsubscribe link whose token matches the stored hash, and one-click headers', async () => {
    await subscribers(1);
    const sent = captureMail();
    const c = await campaign();

    await runNewsletterTick(NOW, LIMITS);

    const [m] = sent;
    expect(m.subject).toBe('[QC] Mẹo tháng 11');

    // Trích xuất token hủy đăng ký từ nội dung văn bản thuần và đối chiếu với hash trong DB.
    const link = new RegExp(`${siteUrl}/huy-dang-ky\\?token=([a-f0-9]{64})`).exec(m.text);
    expect(link).not.toBeNull();
    const [d] = await deliveries(c.id);
    expect(d.unsubscribeTokenHash).toBe(hash(link?.[1] ?? ''));
    expect(m.headers?.['List-Unsubscribe']).toContain(
      `${siteUrl}/huy-dang-ky?token=${link?.[1]}`,
    );
  });

  // Bối cảnh: chiến dịch gắn danh sách featured gồm 1 bài blog đã xuất bản, 1 bài nháp,
  // 1 sản phẩm đang bán (giá 25.000₫) và 1 sản phẩm không tồn tại (`missing`).
  // Hành động: chạy tick gửi email.
  // Kết quả mong đợi: email chỉ hiển thị bài viết đã xuất bản và sản phẩm hợp lệ (kèm định dạng giá),
  // tự động bỏ qua bài nháp và sản phẩm không tồn tại.
  it('shows featured posts and active products, and skips hidden ones', async () => {
    // Chuẩn bị bài viết, thương hiệu, sản phẩm và chiến dịch chứa các mục featured.
    await subscribers(1);
    const admin = await createAdmin();
    const post = await prisma.blogPost.create({
      data: {
        title: 'Bao lâu tẩy giun cho mèo?',
        slug: 'tay-giun-meo',
        content: 'x',
        excerpt: 'Lịch theo tuổi.',
        authorId: admin.id,
        status: 'published',
        publishedAt: minutes(-60),
      },
    });
    const draftPost = await prisma.blogPost.create({
      data: {
        title: 'Bài nháp',
        slug: 'bai-nhap',
        content: 'x',
        authorId: admin.id,
        status: 'draft',
      },
    });
    const { child } = await createBrand();
    const product = await createProduct(child.id, { variants: [{ price: 25_000 }] });
    const sent = captureMail();

    await campaign({
      featured: [
        { type: 'post', id: post.id },
        { type: 'post', id: draftPost.id },
        { type: 'product', id: product.id },
        { type: 'product', id: 'missing' },
      ],
    });

    // Chạy worker và kiểm tra nội dung HTML/text của email.
    await runNewsletterTick(NOW, LIMITS);

    const [m] = sent;
    expect(m.html).toContain(`${siteUrl}/blog/tay-giun-meo`);
    expect(m.html).toContain(`${siteUrl}/san-pham/${product.slug}`);
    expect(m.html).not.toContain('Bài nháp');
    expect(m.text).toMatch(/25\.000\s₫/);
  });
});

// Nhóm kịch bản kiểm thử giới hạn gửi (batch, hạn mức ngày), xử lý lỗi SMTP, khôi phục job treo và hủy chiến dịch.
describe('limits and failures', () => {
  // Bối cảnh: 5 người đăng ký, cấu hình mỗi tick chỉ gửi tối đa 2 email (`batchSize: 2`).
  // Hành động: chạy lần lượt 3 tick ở các phút 0, 1, 2.
  // Kết quả mong đợi: tick 1 gửi đúng 2 email và giữ chiến dịch ở `SENDING`; sau 3 tick gửi đủ
  // 5 người không trùng lặp và chiến dịch chuyển sang `SENT`.
  it('sends at most one batch per tick and resumes on the next', async () => {
    await subscribers(5);
    const sent = captureMail();
    const c = await campaign();

    // Tick 1: gửi lô đầu tiên (2 email), chiến dịch vẫn đang gửi dở.
    await runNewsletterTick(NOW, { dailyLimit: 300, batchSize: 2 });
    expect(sent).toHaveLength(2);
    expect((await reload(c.id)).status).toBe('SENDING');

    // Tick 2 & 3: gửi tiếp 2 email rồi 1 email cuối cùng để hoàn tất.
    await runNewsletterTick(minutes(1), { dailyLimit: 300, batchSize: 2 });
    await runNewsletterTick(minutes(2), { dailyLimit: 300, batchSize: 2 });

    expect(sent).toHaveLength(5);
    expect(new Set(sent.map((m) => m.to)).size).toBe(5);
    expect(await reload(c.id)).toMatchObject({ status: 'SENT', sentCount: 5 });
  });

  // Bối cảnh: 4 người đăng ký, giới hạn ngày là 3 email trong cửa sổ 24 giờ gần nhất.
  // Hành động: chạy tick tại t=0, t=+60 phút, và t=+24 giờ 1 phút.
  // Kết quả mong đợi: chỉ gửi 3 email ở t=0, không gửi thêm ở t=+60 phút;
  // sau khi qua 24 giờ 1 phút hạn mức mở lại thì gửi nốt email thứ 4.
  it('stops at the daily limit counted over the last 24 hours, across campaigns', async () => {
    await subscribers(4);
    const sent = captureMail();
    await campaign();

    // Đạt trần 3 email/ngày ngay ở tick đầu tiên.
    await runNewsletterTick(NOW, { dailyLimit: 3, batchSize: 20 });
    expect(sent).toHaveLength(3);

    // Sau 1 giờ vẫn nằm trong cửa sổ 24 giờ nên không được gửi thêm.
    await runNewsletterTick(minutes(60), { dailyLimit: 3, batchSize: 20 });
    expect(sent).toHaveLength(3);

    // Sau 24 giờ + 1 phút, 3 email cũ đã ra khỏi cửa sổ nên gửi tiếp email thứ 4.
    await runNewsletterTick(minutes(24 * 60 + 1), { dailyLimit: 3, batchSize: 20 });
    expect(sent).toHaveLength(4);
  });

  // Bối cảnh: 2 người đăng ký; mock SMTP trả lỗi tạm thời 421 cho `s0` ở lần thử đầu (lần sau thành công),
  // còn `s1` gặp lỗi vĩnh viễn 550.
  // Hành động: chạy tick 1 để ghi nhận lỗi, sau đó chạy thêm 2 tick nữa.
  // Kết quả mong đợi: sau tick 1, `s0` quay về `PENDING` để chờ retry còn `s1` bị đánh `FAILED` ngay;
  // ở các tick tiếp theo `s0` gửi thành công (`attempts: 2`) và chiến dịch kết thúc với 1 thành công, 1 thất bại.
  it('retries a transient failure and gives up on a permanent one', async () => {
    await subscribers(2);
    // Helper tạo lỗi giả lập giống lỗi từ thư viện SMTP kèm `responseCode`.
    const smtp = (code: number) =>
      Object.assign(new Error(`SMTP ${code} for s@example.com`), { responseCode: code });
    const sent = captureMail((m, n) => (
      m.to === 's0@example.com' && n <= 2
        ? smtp(421)
        : m.to === 's1@example.com'
          ? smtp(550)
          : null
    ));
    const c = await campaign();

    // Tick 1: s0 lỗi tạm thời 421 (trả về PENDING), s1 lỗi vĩnh viễn 550 (FAILED ngay).
    await runNewsletterTick(NOW, LIMITS);
    let rows = await deliveries(c.id);
    expect(rows.map((d) => [d.email, d.status, d.attempts, d.error])).toEqual([
      ['s0@example.com', 'PENDING', 1, 'SMTP 421'],
      ['s1@example.com', 'FAILED', 1, 'SMTP 550'],
    ]);

    // Tick 2 & 3: thử gửi lại cho s0 thành công và kết thúc chiến dịch.
    await runNewsletterTick(minutes(1), LIMITS);
    await runNewsletterTick(minutes(2), LIMITS);
    rows = await deliveries(c.id);
    expect(rows[0]).toMatchObject({ status: 'SENT', attempts: 2 });
    expect(sent.map((m) => m.to)).toEqual(['s0@example.com']);
    expect(await reload(c.id)).toMatchObject({ status: 'SENT', sentCount: 1, failedCount: 1 });
  });

  // Bối cảnh: 1 người đăng ký, mọi lần gửi đều ném lỗi tạm thời `ETIMEDOUT`.
  // Hành động: chạy 4 tick liên tiếp.
  // Kết quả mong đợi: sau đúng 3 lần thử tối đa, delivery bị đánh dấu `FAILED` với lỗi `ETIMEDOUT`
  // và chiến dịch hoàn thành với `sentCount: 0, failedCount: 1`.
  it('marks a delivery FAILED after the last transient attempt', async () => {
    await subscribers(1);
    captureMail(() => Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    const c = await campaign();

    for (let i = 0; i < 4; i++)
      await runNewsletterTick(minutes(i), LIMITS);

    const [d] = await deliveries(c.id);
    expect(d).toMatchObject({ status: 'FAILED', attempts: 3, error: 'ETIMEDOUT' });
    expect(await reload(c.id)).toMatchObject({ status: 'SENT', sentCount: 0, failedCount: 1 });
  });

  // Bối cảnh: server SMTP trả lỗi có thông điệp chứa trực tiếp địa chỉ email người nhận (PII).
  // Hành động: chạy tick gửi email.
  // Kết quả mong đợi: DB chỉ lưu mã lỗi chuẩn hóa `SMTP 550`, không lưu thông điệp gốc để tránh rò rỉ email.
  it('never stores the SMTP message, which can contain the address', async () => {
    await subscribers(1);
    captureMail(() =>
      Object.assign(new Error('550 s0@example.com does not exist'), { responseCode: 550 }),
    );
    const c = await campaign();

    await runNewsletterTick(NOW, LIMITS);

    expect((await deliveries(c.id))[0].error).toBe('SMTP 550');
  });

  // Bối cảnh: một delivery bị kẹt ở trạng thái `SENDING` với `claimedAt` cách đây 5 phút (mô phỏng worker crash).
  // Hành động: chạy tick ở t=0 (mới kẹt 5 phút) rồi chạy lại ở t=+6 phút (đã kẹt 11 phút > ngưỡng 10 phút).
  // Kết quả mong đợi: tick đầu không động vào; tick sau giải phóng delivery bị treo, gửi thành công và đóng chiến dịch.
  it('releases a delivery stuck in SENDING (crash mid-send) after 10 minutes', async () => {
    // Tạo sẵn chiến dịch SENDING và delivery bị treo từ 5 phút trước.
    await subscribers(1);
    const sent = captureMail();
    const c = await campaign({ status: 'SENDING' });
    const sub = await prisma.newsletterSubscriber.findFirstOrThrow();
    await prisma.newsletterDelivery.create({
      data: {
        campaignId: c.id,
        subscriberId: sub.id,
        email: sub.email,
        status: 'SENDING',
        claimedAt: minutes(-5),
      },
    });

    // Ở phút 0 mới kẹt 5 phút (< 10 phút) nên chưa được giải phóng.
    await runNewsletterTick(NOW, LIMITS);
    expect(sent).toHaveLength(0);

    // Ở phút +6 đã quá 10 phút kể từ claimedAt nên được giải phóng và gửi lại.
    await runNewsletterTick(minutes(6), LIMITS);
    expect(sent).toHaveLength(1);
    expect(await reload(c.id)).toMatchObject({ status: 'SENT', sentCount: 1 });
  });

  // Bối cảnh: chiến dịch có 4 người, đã gửi 1 người ở tick đầu, sau đó bị chuyển sang `CANCELLED`.
  // Hành động: chạy tick tiếp theo.
  // Kết quả mong đợi: không gửi thêm bất kỳ email nào (tổng giữ nguyên 1) và trạng thái vẫn là `CANCELLED`.
  it('sends nothing more for a campaign cancelled while sending', async () => {
    await subscribers(4);
    const sent = captureMail();
    const c = await campaign();

    // Gửi 1 email đầu rồi hủy chiến dịch giữa chừng.
    await runNewsletterTick(NOW, { dailyLimit: 300, batchSize: 1 });
    await prisma.newsletterCampaign.update({
      where: { id: c.id },
      data: { status: 'CANCELLED', finishedAt: NOW },
    });

    // Tick tiếp theo phải bỏ qua chiến dịch đã hủy.
    await runNewsletterTick(minutes(1), LIMITS);

    expect(sent).toHaveLength(1);
    expect((await reload(c.id)).status).toBe('CANCELLED');
  });
});

// Nhóm kịch bản kiểm thử chính sách lưu trữ ngắn hạn dữ liệu người nhận (xóa sau 90 ngày).
describe('keeping recipient data short', () => {
  // Bối cảnh: chiến dịch 2 người đã gửi xong tại NOW.
  // Hành động: chạy tick ở ngày thứ 89 và ngày thứ 90 + 1 phút.
  // Kết quả mong đợi: ngày 89 vẫn còn 2 bản ghi delivery; sau 90 ngày toàn bộ delivery bị xóa
  // nhưng các bộ đếm tổng hợp (`recipientCount`, `sentCount`) trên chiến dịch vẫn được giữ nguyên.
  it('deletes the recipients of a finished campaign after 90 days and keeps its counters', async () => {
    await subscribers(2);
    captureMail();
    const c = await campaign();

    // Gửi xong chiến dịch ở t=0.
    await runNewsletterTick(NOW, LIMITS);

    // Sau 89 ngày dữ liệu delivery vẫn còn.
    await runNewsletterTick(minutes(89 * 24 * 60), LIMITS);
    expect(await deliveries(c.id)).toHaveLength(2);

    // Sau 90 ngày + 1 phút, delivery bị dọn sạch nhưng thống kê chiến dịch vẫn còn nguyên.
    await runNewsletterTick(minutes(90 * 24 * 60 + 1), LIMITS);
    expect(await deliveries(c.id)).toHaveLength(0);
    expect(await reload(c.id)).toMatchObject({
      status: 'SENT',
      recipientCount: 2,
      sentCount: 2,
    });
  });
});

// Nhóm kịch bản kiểm thử khi có người hủy đăng ký (unsubscribe) trong lúc chiến dịch vẫn đang chạy.
describe('someone who leaves while the campaign is still going out', () => {
  // Bối cảnh: 3 người đăng ký; tick đầu gửi 1 người do giới hạn ngày = 1; sau đó 1 trong 2 người
  // chưa nhận email chuyển sang `UNSUBSCRIBED`.
  // Hành động: chạy tick tiếp theo khi hạn mức cho phép.
  // Kết quả mong đợi: người đã hủy đăng ký không nhận được email; chiến dịch hoàn thành với
  // `recipientCount: 2` và `sentCount: 2`.
  it('gets nothing more, and the campaign still finishes with the right totals', async () => {
    await subscribers(3);
    const sent = captureMail();
    const c = await campaign();

    // Giới hạn 1 email khiến chiến dịch bị chia nhỏ qua nhiều lần chạy.
    await runNewsletterTick(NOW, { dailyLimit: 1, batchSize: 1 }); // the limit spreads it over days

    // Chọn một người chưa được gửi email và đánh dấu đã hủy đăng ký.
    const first = sent[0].to;
    const leaver = (await prisma.newsletterSubscriber.findFirstOrThrow({
      where: { email: { not: first } },
    }));
    await prisma.newsletterSubscriber.update({
      where: { id: leaver.id },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: minutes(5) },
    });

    // Chạy tick sau để gửi nốt cho những người vẫn còn đăng ký.
    await runNewsletterTick(minutes(10), LIMITS);

    expect(sent.map((m) => m.to)).not.toContain(leaver.email);
    expect(await reload(c.id)).toMatchObject({
      status: 'SENT',
      recipientCount: 2,
      sentCount: 2,
    });
  });

  // Bối cảnh: chiến dịch 3 người gửi xong 1 người rồi bị hủy qua `cancelCampaign`;
  // sau đó những người còn lại chuyển sang `UNSUBSCRIBED`.
  // Hành động: chạy tick tiếp theo.
  // Kết quả mong đợi: không chỉnh sửa lại số liệu hay xóa delivery của chiến dịch đã bị hủy (`CANCELLED`).
  it('does not change the totals of a campaign already cancelled', async () => {
    await subscribers(3);
    const sent = captureMail();
    const c = await campaign();

    // Gửi 1 email rồi hủy chiến dịch.
    await runNewsletterTick(NOW, { dailyLimit: 300, batchSize: 1 });
    await cancelCampaign(c.id, minutes(1));

    // Các người nhận còn lại hủy đăng ký sau khi chiến dịch đã bị hủy.
    await prisma.newsletterSubscriber.updateMany({
      where: { email: { not: sent[0].to } },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: minutes(5) },
    });

    // Tick kế tiếp không được thay đổi tổng số hay bảng delivery của chiến dịch đã CANCELLED.
    await runNewsletterTick(minutes(10), LIMITS);

    expect(await reload(c.id)).toMatchObject({
      status: 'CANCELLED',
      recipientCount: 3,
      sentCount: 1,
    });
    expect(await deliveries(c.id)).toHaveLength(3);
  });

  // Bối cảnh: 2 người nằm chung trong 1 batch; trong lúc `sendMail` đang chạy cho người thứ nhất,
  // người thứ hai lập tức chuyển sang `UNSUBSCRIBED`.
  // Hành động: chạy tick đầu tiên và thêm một tick nữa.
  // Kết quả mong đợi: người thứ hai bị bỏ qua ngay trong cùng batch (chỉ có 1 email được gửi)
  // và chiến dịch hoàn thành ở trạng thái `SENT`.
  it('is skipped even when leaving in the middle of a batch', async () => {
    await subscribers(2);
    const sent: string[] = [];

    // Mock transport: ngay khi gửi xong email đầu tiên thì đánh dấu người còn lại là UNSUBSCRIBED.
    setMailTransportForTests({
      sendMail: async (m) => {
        sent.push(m.to as string);
        await prisma.newsletterSubscriber.updateMany({
          where: { email: { not: m.to as string } },
          data: { status: 'UNSUBSCRIBED' },
        });
      },
    });

    const c = await campaign();

    // Tick 1 kiểm tra lại trạng thái trước khi gửi từng email trong batch nên bỏ qua người thứ hai.
    await runNewsletterTick(NOW, LIMITS);
    expect(sent).toHaveLength(1);

    // Tick 2 xác nhận không gửi thêm và chiến dịch đã hoàn tất.
    await runNewsletterTick(minutes(1), LIMITS);
    expect(sent).toHaveLength(1);
    expect((await reload(c.id)).status).toBe('SENT');
  });
});

// Nhóm kịch bản kiểm thử tranh chấp (race condition) khi một lượt gửi chạy quá lâu vượt quá thời hạn claim.
describe('a send that outlived its claim', () => {
  // Trong lúc email đang trên đường gửi đi, claim cũ bị coi là treo, được giải phóng
  // và một worker khác đã nhận lại delivery đó với `attempts: 2` và `claimedAt` mới hơn.
  const reclaimedDuringSend = (fail: boolean) =>
    setMailTransportForTests({
      sendMail: async () => {
        await prisma.newsletterDelivery.updateMany({
          data: { status: 'SENDING', attempts: 2, claimedAt: minutes(11) },
        });
        if (fail) {
          throw Object.assign(new Error('x'), { responseCode: 550 });
        }
      },
    });

  // Bối cảnh: delivery bị worker khác claim lại giữa lúc lượt gửi cũ đang thực thi,
  // sau đó lượt gửi cũ kết thúc (thử cả hai nhánh: thành công `false` và lỗi 550 `true`).
  // Hành động: chạy `runNewsletterTick`.
  // Kết quả mong đợi: lượt gửi cũ không ghi đè claim mới (`status: 'SENDING', attempts: 2, claimedAt: minutes(11)`)
  // và không cộng dồn `sentCount`/`failedCount` cho chiến dịch.
  it.each([false, true])('does not touch the newer claim (failed: %s)', async (fail) => {
    await subscribers(1);
    reclaimedDuringSend(fail);
    const c = await campaign();

    await runNewsletterTick(NOW, LIMITS);

    expect(await deliveries(c.id)).toEqual([
      expect.objectContaining({ status: 'SENDING', attempts: 2, claimedAt: minutes(11) }),
    ]);
    expect(await reload(c.id)).toMatchObject({
      status: 'SENDING',
      sentCount: 0,
      failedCount: 0,
    });
  });
});

// Nhóm kịch bản kiểm thử chi tiết cách tính hạn mức gửi hằng ngày khi có nhiều email đang gửi song song.
describe('the daily limit', () => {
  // Bối cảnh: 5 người đăng ký; 1 email đã gửi xong (`SENT`), 2 delivery khác đang ở trạng thái `SENDING`.
  // Hành động: chạy tick tiếp theo với `dailyLimit: 4`.
  // Kết quả mong đợi: hạn mức 4 phải tính cả 2 email đang gửi (1 đã gửi + 2 đang gửi = 3),
  // nên chỉ còn chỗ cho đúng 1 email nữa (tổng `sent` = 2).
  it('counts emails being sent right now as well', async () => {
    await subscribers(5);
    const sent = captureMail();
    const c = await campaign();

    // Tick 1 gửi 1 email, để lại 4 delivery ở trạng thái PENDING.
    await runNewsletterTick(NOW, { dailyLimit: 1, batchSize: 1 });

    // Giả lập 2 delivery đang được worker khác giữ để gửi song song (SENDING).
    const pending = await prisma.newsletterDelivery.findMany({
      where: { campaignId: c.id, status: 'PENDING' },
      take: 2,
    });
    await prisma.newsletterDelivery.updateMany({
      where: { id: { in: pending.map((d) => d.id) } },
      data: { status: 'SENDING', claimedAt: minutes(1) },
    });

    // Với dailyLimit = 4: 1 đã gửi + 2 đang gửi chỉ còn 1 suất gửi thêm.
    await runNewsletterTick(minutes(2), { dailyLimit: 4, batchSize: 20 });
    expect(sent).toHaveLength(2); // 1 sent + 2 on their way leaves room for 1
  });
});

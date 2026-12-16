// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { afterEach, describe, expect, it } from 'vitest';
import { siteUrl } from '../../config/env';
import { NEWSLETTER_CONSENT_TEXT } from '../../constants/newsletter';
import { setMailTransportForTests, type MailMessage } from '../../services/email.service';
import { purgePending } from '../../services/newsletter.service';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import { createAdmin } from './helpers/factories';

/**
 * Kiểm thử đầu-cuối (end-to-end) cho tính năng đăng ký nhận bản tin (Newsletter — spec 2026-11-07):
 * - Luồng xác nhận 2 bước (double opt-in): đăng ký → xác nhận email → hủy đăng ký.
 * - Chống dò tìm email (trả về phản hồi giống nhau), gửi lại link sau 10 phút, từ chối token hết hạn/đã dùng.
 * - Xử lý gửi trùng đồng thời (race condition), giới hạn tần suất theo IP (rate limit) và dọn bản ghi quá hạn.
 * - Các API quản trị (admin): lọc, tìm kiếm, phân trang, xuất CSV an toàn chống formula injection và xóa người đăng ký.
 *
 * Lưu ý: API trả về trước khi email gửi xong (bất đồng bộ), nên test gắn transport giả lập kèm hàm `nth(n)`
 * để chờ chính xác thời điểm email thứ `n` được gửi ra.
 */

// Helper gọi API đăng ký nhận bản tin, cho phép gắn header `X-Forwarded-For` để kiểm thử giới hạn theo IP.
const subscribe = (email: string, ip?: string) => {
  const req = call('post', '/api/v1/newsletter/subscribe', { brand: null });
  return (ip ? req.set('X-Forwarded-For', ip) : req).send({ email, consent: true });
};

// Helper gọi API xác nhận đăng ký bằng token lấy từ email.
const confirmToken = (token: string) =>
  call('post', '/api/v1/newsletter/confirm', { brand: null }).send({ token });

// Helper gọi API hủy đăng ký bằng token lấy từ email.
const unsubscribeToken = (token: string) =>
  call('post', '/api/v1/newsletter/unsubscribe', { brand: null }).send({ token });

// Truy vấn trực tiếp bản ghi người đăng ký trong DB theo địa chỉ email.
const row = (email: string) => prisma.newsletterSubscriber.findUnique({ where: { email } });

// Chờ ngắn 100ms để các tác vụ gửi email nền chạy xong trước khi khẳng định không có email dư thừa.
const settle = () => new Promise((r) => setTimeout(r, 100));

// Trích xuất giá trị query param `token` từ đường dẫn đầu tiên xuất hiện trong nội dung text của email.
const tokenIn = (m: MailMessage) =>
  new URL(/https?:\/\/\S+/.exec(m.text)?.[0] ?? '').searchParams.get('token') ?? '';

/**
 * Gắn transport email giả lập để bắt mọi email gửi đi trong test.
 * Trả về mảng `sent` và hàm `nth(n)` trả về Promise chờ cho đến khi email thứ `n` (1-indexed) được gửi.
 */
function captureMail() {
  const sent: MailMessage[] = [];
  const waiters: (() => void)[] = [];

  setMailTransportForTests({
    sendMail: async (m) => {
      sent.push(m);
      // Đánh thức toàn bộ các lời gọi `nth(...)` đang chờ có email mới.
      waiters.splice(0).forEach((w) => w());
    },
  });

  const nth = (n: number) =>
    new Promise<MailMessage>((resolve) => {
      const check = () => (sent.length >= n ? resolve(sent[n - 1]) : waiters.push(check));
      check();
    });

  return { sent, nth };
}

// Khôi phục transport email mặc định sau mỗi test case.
afterEach(() => setMailTransportForTests(null));

// Nhóm kịch bản kiểm thử luồng xác nhận 2 bước (double opt-in), bảo mật token, chống trùng lặp và rate limit.
describe('double opt-in', () => {
  // Bối cảnh: người dùng đăng ký bằng email có chữ hoa và khoảng trắng dư (`'An@Example.com '`).
  // Hành động: đăng ký → bấm xác nhận bằng token trong email 1 → hủy đăng ký 2 lần bằng token trong email chào mừng.
  // Kết quả mong đợi: email được chuẩn hóa về chữ thường, lưu `PENDING` cùng `consentText`; sau xác nhận chuyển
  // `CONFIRMED` và gửi mail chào mừng kèm link hủy; hủy đăng ký chuyển `UNSUBSCRIBED` và gọi lại vẫn trả về 200.
  it('subscribe → confirm → unsubscribe', async () => {
    const mail = captureMail();

    // Bước 1: Đăng ký mới và chờ email xác nhận đầu tiên.
    expect((await subscribe('An@Example.com ')).status).toBe(200);
    const confirmMail = await mail.nth(1);
    expect(confirmMail.to).toBe('an@example.com');
    expect(confirmMail.text).toContain(`${siteUrl}/xac-nhan-dang-ky?token=`);
    const pending = await row('an@example.com');
    expect(pending?.status).toBe('PENDING');
    expect(pending?.consentText).toBe(NEWSLETTER_CONSENT_TEXT);

    // Bước 2: Xác nhận token và chờ email chào mừng kèm liên kết hủy đăng ký.
    expect((await confirmToken(tokenIn(confirmMail))).status).toBe(200);
    const welcome = await mail.nth(2);
    expect(welcome.text).toContain(`${siteUrl}/huy-dang-ky?token=`);
    expect((await row('an@example.com'))?.status).toBe('CONFIRMED');

    // Bước 3: Hủy đăng ký (gọi 2 lần để kiểm tra tính idempotent) và kiểm tra trạng thái cuối.
    expect((await unsubscribeToken(tokenIn(welcome))).status).toBe(200);
    expect((await unsubscribeToken(tokenIn(welcome))).status).toBe(200);
    expect((await row('an@example.com'))?.status).toBe('UNSUBSCRIBED');
  });

  // Bối cảnh: có 3 trường hợp gọi đăng ký: địa chỉ đã `CONFIRMED`, địa chỉ mới hoàn toàn, và địa chỉ đang `PENDING`.
  // Hành động: gọi API `subscribe` cho cả 3 trường hợp và chờ tác vụ nền ổn định.
  // Kết quả mong đợi: body phản hồi của cả 3 đều giống hệt nhau (không lộ trạng thái email),
  // và chỉ gửi đúng 3 email (không gửi cho người đã xác nhận, không gửi lặp tức thì khi vừa đăng ký).
  it('answers the same for a new, a pending and a confirmed address', async () => {
    const mail = captureMail();

    // Tạo một địa chỉ đã xác nhận xong (phát sinh 2 email: xác nhận + chào mừng).
    const first = await subscribe('b@example.com');
    await confirmToken(tokenIn(await mail.nth(1)));
    await mail.nth(2);

    // Gửi lại đăng ký cho địa chỉ đã CONFIRMED, địa chỉ mới, và lặp lại ngay khi còn PENDING.
    const confirmed = await subscribe('b@example.com');
    const fresh = await subscribe('c@example.com');
    await mail.nth(3);
    const pending = await subscribe('c@example.com');

    // Chờ ngắn để đảm bảo không có email nền nào bị gửi thêm ngoài dự kiến.
    await settle();
    expect([confirmed.body, fresh.body, pending.body]).toEqual([
      first.body,
      first.body,
      first.body,
    ]);
    expect(mail.sent).toHaveLength(3); // nothing for the confirmed one, nothing for the quick repeat
  });

  // Bối cảnh: người dùng đã đăng ký trước đó 11 phút (vượt ngưỡng cooldown 10 phút) nhưng chưa xác nhận.
  // Hành động: gọi `subscribe` lại để nhận email mới, sau đó thử xác nhận bằng token cũ rồi token mới.
  // Kết quả mong đợi: hệ thống cấp token mới làm vô hiệu hóa token cũ (`INVALID_TOKEN`), còn token mới trả về 200.
  it('resends after 10 minutes with a new link; the old one stops working', async () => {
    const mail = captureMail();

    // Đăng ký lần 1 và lùi `confirmSentAt` về 11 phút trước.
    await subscribe('d@example.com');
    const old = await mail.nth(1);
    await prisma.newsletterSubscriber.update({
      where: { email: 'd@example.com' },
      data: { confirmSentAt: new Date(Date.now() - 11 * 60 * 1000) },
    });

    // Đăng ký lại để nhận liên kết xác nhận mới.
    await subscribe('d@example.com');
    const fresh = await mail.nth(2);

    // Token cũ phải mất hiệu lực, chỉ token mới xác nhận thành công.
    expect((await confirmToken(tokenIn(old))).body.error.code).toBe('INVALID_TOKEN');
    expect((await confirmToken(tokenIn(fresh))).status).toBe(200);
  });

  // Bối cảnh: 1 token xác nhận đã hết hạn (`confirmExpiresAt` ở quá khứ), 1 token xác nhận đã dùng rồi,
  // và 1 token hủy đăng ký không tồn tại.
  // Hành động: lần lượt gọi `confirmToken` và `unsubscribeToken`.
  // Kết quả mong đợi: tất cả các token không hợp lệ đều bị từ chối với mã lỗi `INVALID_TOKEN`.
  it('refuses an expired link, a used one and an unknown unsubscribe token', async () => {
    const mail = captureMail();

    // Trường hợp 1: Token xác nhận đã hết hạn.
    await subscribe('e@example.com');
    const expired = await mail.nth(1);
    await prisma.newsletterSubscriber.update({
      where: { email: 'e@example.com' },
      data: { confirmExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await confirmToken(tokenIn(expired))).body.error.code).toBe('INVALID_TOKEN');

    // Trường hợp 2 & 3: Token đã dùng một lần (không thể dùng lại) và token hủy đăng ký giả.
    await subscribe('f@example.com');
    const ok = await mail.nth(2);
    expect((await confirmToken(tokenIn(ok))).status).toBe(200);
    expect((await confirmToken(tokenIn(ok))).body.error.code).toBe('INVALID_TOKEN');
    expect((await unsubscribeToken('not-a-real-token')).body.error.code).toBe('INVALID_TOKEN');
  });

  // Bối cảnh: người dùng đã hoàn tất quy trình đăng ký → xác nhận → hủy đăng ký.
  // Hành động: đăng ký lại với cùng email và xác nhận bằng liên kết mới gửi ra.
  // Kết quả mong đợi: xác nhận trả về 200 và trạng thái trong DB chuyển lại thành `CONFIRMED`.
  it('lets someone who unsubscribed subscribe again', async () => {
    const mail = captureMail();

    // Đi hết chu kỳ đầu tiên để đưa người dùng sang trạng thái UNSUBSCRIBED.
    await subscribe('g@example.com');
    await confirmToken(tokenIn(await mail.nth(1)));
    await unsubscribeToken(tokenIn(await mail.nth(2)));

    // Đăng ký lại và xác nhận bằng email thứ 3.
    await subscribe('g@example.com');
    expect((await confirmToken(tokenIn(await mail.nth(3)))).status).toBe(200);
    expect((await row('g@example.com'))?.status).toBe('CONFIRMED');
  });

  // Bối cảnh: hai request đăng ký cho cùng một email được gửi đồng thời tại cùng một thời điểm (race condition).
  // Hành động: chạy song song 2 lời gọi `subscribe` bằng `Promise.all` rồi chờ tác vụ nền ổn định.
  // Kết quả mong đợi: cả hai request đều trả về 200, nhưng DB chỉ có duy nhất 1 bản ghi và chỉ gửi 1 email.
  it('creates one row and sends one email for two signups at the same moment', async () => {
    const mail = captureMail();

    // Bắn đồng thời 2 request giống nhau để kiểm tra xử lý tranh chấp ở tầng DB/service.
    const answers = await Promise.all([subscribe('h@example.com'), subscribe('h@example.com')]);
    await settle();

    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.newsletterSubscriber.count({ where: { email: 'h@example.com' } })).toBe(1);
    expect(mail.sent).toHaveLength(1);
  });

  // Bối cảnh: 6 request đăng ký liên tiếp cùng xuất phát từ một địa chỉ IP (`203.0.113.90`).
  // Hành động: gửi 6 request liên tiếp với các email khác nhau.
  // Kết quả mong đợi: 5 request đầu thành công (200), request thứ 6 bị chặn bởi rate limit (429).
  it('limits signups to 5 per 15 minutes per visitor IP', async () => {
    captureMail();
    const statuses: number[] = [];

    for (let i = 0; i < 6; i += 1)
      statuses.push((await subscribe(`r${i}@example.com`, '203.0.113.90')).status);

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

// Nhóm kịch bản kiểm thử tác vụ dọn dẹp các đăng ký chưa xác nhận quá hạn.
describe('purge', () => {
  // Bối cảnh: DB có 1 bản ghi `PENDING` quá 7 ngày (8 ngày), 1 bản ghi `PENDING` mới tạo,
  // và 1 bản ghi `CONFIRMED` cũ 8 ngày.
  // Hành động: gọi `purgePending()`.
  // Kết quả mong đợi: chỉ xóa đúng 1 bản ghi `PENDING` quá hạn 7 ngày; 2 bản ghi còn lại giữ nguyên.
  it('deletes unconfirmed signups older than 7 days and nothing else', async () => {
    // Chuẩn bị 3 bản ghi đại diện cho các trường hợp cần xóa và cần giữ lại.
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const base = { consentText: NEWSLETTER_CONSENT_TEXT };
    await prisma.newsletterSubscriber.createMany({
      data: [
        { ...base, email: 'old-pending@example.com', status: 'PENDING', consentAt: old },
        { ...base, email: 'new-pending@example.com', status: 'PENDING', consentAt: new Date() },
        { ...base, email: 'old-confirmed@example.com', status: 'CONFIRMED', consentAt: old },
      ],
    });

    // Thực thi dọn dẹp và kiểm tra danh sách email còn lại trong DB.
    expect(await purgePending()).toBe(1);
    const left = await prisma.newsletterSubscriber.findMany({
      select: { email: true },
      orderBy: { email: 'asc' },
    });
    expect(left.map((r) => r.email)).toEqual([
      'new-pending@example.com',
      'old-confirmed@example.com',
    ]);
  });
});

// Nhóm kịch bản kiểm thử các API quản trị người đăng ký bản tin dành cho admin.
describe('admin', () => {
  // Tạo tập dữ liệu mẫu gồm 4 người đăng ký (có cả email bắt đầu bằng `=` để test bảo mật CSV) và trả về token admin.
  async function seed() {
    const base = { consentText: NEWSLETTER_CONSENT_TEXT, consentAt: new Date() };
    await prisma.newsletterSubscriber.createMany({
      data: [
        { ...base, email: 'p1@example.com', status: 'PENDING' },
        { ...base, email: 'c1@example.com', status: 'CONFIRMED', confirmedAt: new Date() },
        { ...base, email: '=cmd@example.com', status: 'CONFIRMED', confirmedAt: new Date() },
        { ...base, email: 'u1@example.com', status: 'UNSUBSCRIBED' },
      ],
    });
    return (await createAdmin()).token;
  }

  // Trích xuất và sắp xếp tăng dần danh sách email từ response API để so sánh ổn định.
  const emails = (body: { data: { email: string }[] }) => body.data.map((r) => r.email).sort();

  // Bối cảnh: dữ liệu mẫu gồm 4 người đăng ký ở đủ 3 trạng thái.
  // Hành động: gọi API lấy danh sách kèm lọc `status=CONFIRMED`, tìm kiếm `q=P1`, và phân trang `pageSize=1&page=2`.
  // Kết quả mong đợi: mỗi truy vấn trả đúng dữ liệu và metadata phân trang, đồng thời không lộ bất kỳ trường `*TokenHash` nào.
  it('lists with a status filter, search and pagination, without token hashes', async () => {
    const token = await seed();

    // Kiểm tra lọc theo trạng thái CONFIRMED và đảm bảo không rò rỉ hash của token.
    const confirmed = await call('get', '/api/v1/newsletter/subscribers?status=CONFIRMED', {
      token,
      brand: null,
    });
    expect(emails(confirmed.body)).toEqual(['=cmd@example.com', 'c1@example.com']);
    expect(confirmed.body.meta).toEqual({ page: 1, pageSize: 20, total: 2 });
    expect(JSON.stringify(confirmed.body)).not.toMatch(/TokenHash/);

    // Kiểm tra tìm kiếm theo từ khóa không phân biệt chữ hoa/thường.
    const search = await call('get', '/api/v1/newsletter/subscribers?q=P1', {
      token,
      brand: null,
    });
    expect(emails(search.body)).toEqual(['p1@example.com']);

    // Kiểm tra phân trang với kích thước trang 1.
    const paged = await call('get', '/api/v1/newsletter/subscribers?pageSize=1&page=2', {
      token,
      brand: null,
    });
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.meta.total).toBe(4);
  });

  // Bối cảnh: dữ liệu mẫu có 2 người CONFIRMED, trong đó có địa chỉ nguy hiểm bắt đầu bằng dấu `=` (`=cmd@example.com`).
  // Hành động: gọi API xuất CSV danh sách người đăng ký.
  // Kết quả mong đợi: tên file đúng mẫu `newsletter-YYYY-MM-DD.csv`, chỉ xuất người CONFIRMED,
  // và giá trị bắt đầu bằng `=` được chèn dấu nháy đơn phía trước để chống CSV formula injection.
  it('exports only confirmed people, formula-safe', async () => {
    const token = await seed();
    const res = await call('get', '/api/v1/newsletter/subscribers/export', { token, brand: null });

    expect(res.body.data.filename).toMatch(/^newsletter-\d{4}-\d{2}-\d{2}\.csv$/);
    // Loại bỏ ký tự UTF-8 BOM ở đầu file CSV trước khi tách từng dòng.
    const lines = (res.body.data.csv as string).replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe('"email","confirmedAt","consentAt"');
    expect(lines.slice(1).map((l) => l.split(',')[0]).sort()).toEqual([
      '"\'=cmd@example.com"',
      '"c1@example.com"',
    ]);
  });

  // Bối cảnh: tồn tại người đăng ký `u1@example.com` trong DB.
  // Hành động: gọi API xóa theo ID của người đó, rồi gọi xóa lại thêm một lần nữa với cùng ID.
  // Kết quả mong đợi: lần 1 trả về 200 và bản ghi biến mất khỏi DB; lần 2 trả về 404.
  it('deletes one subscriber, 404 for an unknown id', async () => {
    const token = await seed();
    const target = await row('u1@example.com');

    // Xóa lần 1 thành công và xác nhận bản ghi đã bị xóa khỏi DB.
    expect(
      (await call('delete', `/api/v1/newsletter/subscribers/${target?.id}`, { token, brand: null }))
        .status,
    ).toBe(200);
    expect(await row('u1@example.com')).toBeNull();

    // Xóa lại cùng ID không còn tồn tại phải trả về 404.
    expect(
      (await call('delete', `/api/v1/newsletter/subscribers/${target?.id}`, { token, brand: null }))
        .status,
    ).toBe(404);
  });
});

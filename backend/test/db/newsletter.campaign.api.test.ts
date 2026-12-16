// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * File test API quản lý chiến dịch bản tin (Newsletter Campaign) dành cho quản trị viên
 * và luồng người nhận hủy đăng ký từ email chiến dịch (theo spec 2026-11-10).
 *
 * Mục tiêu kiểm thử:
 * - Đảm bảo toàn bộ vòng đời chiến dịch (tạo nháp, xem chi tiết, liệt kê/lọc/phân trang,
 *   chỉnh sửa, xóa, lên lịch gửi, hủy lịch/dừng gửi, gửi thử cho admin) tuân thủ đúng
 *   phân quyền, validation và trạng thái khóa (DRAFT / SCHEDULED / SENDING / SENT / CANCELLED).
 * - Đảm bảo liên kết hủy đăng ký trong email và chuẩn one-click unsubscribe (RFC 8058)
 *   cập nhật đúng trạng thái người đăng ký, đếm chính xác lượt hủy và không vô tình hủy
 *   người dùng đã đăng ký lại sau đó.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { NEWSLETTER_CONSENT_TEXT } from '../../constants/newsletter';
import { setMailTransportForTests, type MailMessage } from '../../services/email.service';
import { runNewsletterTick } from '../../services/newsletterSend.service';
import prisma from '../../services/prisma';
import { LEAK, call } from './helpers/http';
import { createAdmin, createBrand, createProduct, createUser } from './helpers/factories';

// Đường dẫn gốc của nhóm API quản trị chiến dịch bản tin.
const BASE = '/api/v1/newsletter/campaigns';

// Helper tạo payload mặc định hợp lệ để tạo chiến dịch, cho phép ghi đè từng trường khi test.
const body = (extra: Record<string, unknown> = {}) => ({
  subject: 'Mẹo tháng 11',
  preheader: 'Lịch tẩy giun',
  content: '## Chào\n\nNội dung.',
  ...extra,
});

// Helper gom gọn các lời gọi HTTP tới API chiến dịch kèm token xác thực (không gắn header brand).
const api = (token: string) => ({
  create: (b: Record<string, unknown> = body()) =>
    call('post', BASE, { token, brand: null }).send(b),
  list: (q = '') => call('get', `${BASE}${q}`, { token, brand: null }),
  get: (id: string) => call('get', `${BASE}/${id}`, { token, brand: null }),
  patch: (id: string, b: Record<string, unknown>) =>
    call('patch', `${BASE}/${id}`, { token, brand: null }).send(b),
  remove: (id: string) => call('delete', `${BASE}/${id}`, { token, brand: null }),
  schedule: (id: string, b: Record<string, unknown> = {}) =>
    call('post', `${BASE}/${id}/schedule`, { token, brand: null }).send(b),
  cancel: (id: string) => call('post', `${BASE}/${id}/cancel`, { token, brand: null }).send({}),
  test: (id: string) => call('post', `${BASE}/${id}/test`, { token, brand: null }).send({}),
});

// Helper cập nhật trực tiếp trạng thái chiến dịch trong DB để giả lập các trạng thái đã gửi/đã khóa.
const setStatus = (id: string, status: 'SENDING' | 'SENT' | 'CANCELLED') =>
  prisma.newsletterCampaign.update({
    where: { id },
    data: { status },
  });

// Helper tính mốc thời gian ISO cách hiện tại `n` phút (số âm là quá khứ, số dương là tương lai).
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

// Mock tầng gửi mail (SMTP transport):
// - Khi fail = false: lưu toàn bộ email được gửi vào mảng `sent` để kiểm tra.
// - Khi fail = true: giả lập lỗi xác thực SMTP 535 để kiểm tra xử lý lỗi.
function captureMail(fail = false) {
  const sent: MailMessage[] = [];
  setMailTransportForTests({
    sendMail: async (m) => {
      if (fail) {
        throw Object.assign(new Error('535 auth failed'), { responseCode: 535 });
      }
      sent.push(m);
    },
  });
  return sent;
}

// Khôi phục transport gửi mail về mặc định sau mỗi test để không ảnh hưởng các test khác.
afterEach(() => setMailTransportForTests(null));

// Nhóm test các thao tác tạo mới, đọc chi tiết, liệt kê, validate dữ liệu và phân quyền chiến dịch.
describe('create, read, list', () => {
  // Bối cảnh: Admin tồn tại cùng 1 bài blog đã xuất bản và 1 sản phẩm hợp lệ.
  // Hành động: Tạo chiến dịch nháp (không quảng cáo) đính kèm 2 mục nổi bật, rồi gọi GET chi tiết.
  // Kỳ vọng: Tạo thành công (201) ở trạng thái DRAFT; GET trả về đủ nội dung và thông tin featuredItems đã resolve.
  it('creates a draft and reads it back with its featured items resolved', async () => {
    // Chuẩn bị dữ liệu: tạo admin, bài viết blog và sản phẩm để gắn vào mục nổi bật.
    const admin = await createAdmin();
    const post = await prisma.blogPost.create({
      data: {
        title: 'Tẩy giun',
        slug: 'tay-giun',
        content: 'x',
        authorId: admin.id,
        status: 'published',
        publishedAt: new Date(),
      },
    });
    const { child } = await createBrand();
    const product = await createProduct(child.id, { name: 'Pate mèo 85g' });

    // Gọi API tạo chiến dịch với danh sách featured gồm 1 sản phẩm và 1 bài viết.
    const res = await api(admin.token).create(
      body({
        isAdvertising: false,
        featured: [
          { type: 'product', id: product.id },
          { type: 'post', id: post.id },
        ],
      }),
    );

    // Kiểm tra kết quả tạo chiến dịch.
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      subject: 'Mẹo tháng 11',
      status: 'DRAFT',
      isAdvertising: false,
      scheduledAt: null,
    });

    // Gọi API đọc chi tiết và kiểm tra nội dung cùng các mục nổi bật đã được tra cứu đầy đủ.
    const got = await api(admin.token).get(res.body.data.id);
    expect(got.status).toBe(200);
    expect(got.body.data.content).toBe('## Chào\n\nNội dung.');
    expect(got.body.data.featuredItems).toEqual([
      { type: 'product', id: product.id, title: 'Pate mèo 85g', available: true },
      { type: 'post', id: post.id, title: 'Tẩy giun', available: true },
    ]);
  });

  // Bối cảnh: Admin tạo chiến dịch mà không truyền cờ `isAdvertising`.
  // Hành động: Gọi API tạo chiến dịch với payload mặc định.
  // Kỳ vọng: Hệ thống mặc định gắn `isAdvertising = true` (email quảng cáo có nhãn [QC]).
  it('defaults to an advertising email ([QC] label)', async () => {
    const admin = await createAdmin();
    expect((await api(admin.token).create()).body.data.isAdvertising).toBe(true);
  });

  // Bối cảnh: Có 2 chiến dịch tạo liên tiếp (A rồi B), trong đó A đã chuyển sang trạng thái SENT.
  // Hành động: Gọi API liệt kê mặc định, lọc theo status=SENT, phân trang page 2, và lọc status không hợp lệ.
  // Kỳ vọng: Danh sách sắp xếp mới nhất trước (B rồi A), không trả trường content nặng, lọc & phân trang đúng, status sai trả 422.
  it('lists newest first, filters by status and paginates', async () => {
    // Chuẩn bị dữ liệu: tạo chiến dịch A trước, B sau, rồi đổi A thành SENT.
    const admin = await createAdmin();
    const a = (await api(admin.token).create(body({ subject: 'A' }))).body.data;
    const b = (await api(admin.token).create(body({ subject: 'B' }))).body.data;
    await setStatus(a.id, 'SENT');

    // Kiểm tra danh sách mặc định: mới nhất đứng đầu, có metadata phân trang và ẩn trường content cho nhẹ response.
    const all = await api(admin.token).list();
    expect(all.body.data.map((c: { subject: string }) => c.subject)).toEqual(['B', 'A']);
    expect(all.body.meta).toMatchObject({ page: 1, total: 2 });
    expect(all.body.data[0]).not.toHaveProperty('content');

    // Kiểm tra lọc theo trạng thái SENT chỉ trả về chiến dịch A.
    const sent = await api(admin.token).list('?status=SENT');
    expect(sent.body.data.map((c: { id: string }) => c.id)).toEqual([a.id]);

    // Kiểm tra phân trang: mỗi trang 1 bản ghi thì trang 2 là chiến dịch cũ hơn (A).
    const page2 = await api(admin.token).list('?pageSize=1&page=2');
    expect(page2.body.data.map((c: { id: string }) => c.id)).toEqual([a.id]);
    expect(b.id).toBeTruthy();

    // Kiểm tra giá trị status không tồn tại bị từ chối bằng 422.
    expect((await api(admin.token).list('?status=WHATEVER')).status).toBe(422);
  });

  // Bối cảnh: Admin gửi các payload không hợp lệ ở nhiều trường khác nhau (tiêu đề rỗng/quá dài,
  // preheader quá dài, nội dung rỗng/quá 20.000 ký tự, cờ quảng cáo sai kiểu, quá 6 mục nổi bật,
  // loại mục lạ, trùng lặp mục hoặc ID không tồn tại).
  // Hành động: Gọi API tạo chiến dịch với từng trường hợp sai.
  // Kỳ vọng: Trả về 422, chỉ rõ đúng `path` của trường bị lỗi và không rò rỉ thông tin nhạy cảm (LEAK).
  it.each([
    ['an empty subject', { subject: '  ' }, 'subject'],
    ['a subject over 150 characters', { subject: 'x'.repeat(151) }, 'subject'],
    ['a preheader over 150 characters', { preheader: 'x'.repeat(151) }, 'preheader'],
    ['empty content', { content: '' }, 'content'],
    ['content over 20 000 characters', { content: 'x'.repeat(20_001) }, 'content'],
    ['a non-boolean advertising flag', { isAdvertising: 'yes' }, 'isAdvertising'],
    [
      'more than 6 featured items',
      { featured: Array.from({ length: 7 }, (_, i) => ({ type: 'post', id: `p${i}` })) },
      'featured',
    ],
    [
      'a featured item of an unknown type',
      { featured: [{ type: 'video', id: 'x' }] },
      'featured[0].type',
    ],
    [
      'the same featured item twice',
      { featured: [{ type: 'post', id: 'x' }, { type: 'post', id: 'x' }] },
      'featured',
    ],
    [
      'a featured item that does not exist',
      { featured: [{ type: 'post', id: 'missing' }] },
      'featured',
    ],
  ])('refuses %s with 422 on that field', async (_name, extra, field) => {
    const admin = await createAdmin();
    const res = await api(admin.token).create(body(extra));

    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });

  // Bối cảnh: Có 1 chiến dịch do admin tạo, 1 khách hàng thường và 1 UUID không tồn tại.
  // Hành động: Gọi API không token, gọi bằng token khách hàng và gọi xem ID không tồn tại bằng token admin.
  // Kỳ vọng: Không token → 401; khách hàng thường → 403; ID không tồn tại → 404.
  it('is 401 without a token, 403 for a customer, 404 for an unknown id', async () => {
    const admin = await createAdmin();
    const customer = await createUser();
    const { id } = (await api(admin.token).create()).body.data;

    expect((await call('get', `${BASE}/${id}`, { brand: null })).status).toBe(401);
    expect((await api(customer.token).get(id)).status).toBe(403);
    expect((await api(customer.token).create()).status).toBe(403);
    expect((await api(admin.token).get('00000000-0000-0000-0000-000000000000')).status).toBe(404);
  });
});

// Nhóm test chỉnh sửa và xóa chiến dịch theo quy tắc khóa trạng thái.
describe('edit and delete', () => {
  // Bối cảnh: Admin có 1 chiến dịch nháp, sau đó lên lịch gửi sau 60 phút.
  // Hành động: PATCH tiêu đề khi còn DRAFT, rồi PATCH nội dung khi đã ở trạng thái SCHEDULED.
  // Kỳ vọng: Cả hai lần sửa đều thành công (200); lần sửa sau vẫn giữ nguyên trạng thái SCHEDULED và giờ hẹn cũ.
  it('edits a draft and a scheduled campaign, keeping the send time', async () => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;

    // Sửa tiêu đề khi chiến dịch đang là bản nháp.
    expect((await api(admin.token).patch(id, { subject: 'Mới' })).body.data.subject).toBe('Mới');

    // Lên lịch chiến dịch rồi tiếp tục sửa nội dung.
    const at = inMinutes(60);
    await api(admin.token).schedule(id, { scheduledAt: at });
    const res = await api(admin.token).patch(id, { content: 'Nội dung mới' });

    // Kiểm tra nội dung đã đổi nhưng lịch gửi không bị mất.
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: at,
      content: 'Nội dung mới',
    });
  });

  // Bối cảnh: Chiến dịch đang ở một trong các trạng thái khóa: SENDING, SENT hoặc CANCELLED.
  // Hành động: Admin gọi PATCH để đổi tiêu đề chiến dịch.
  // Kỳ vọng: Từ chối với mã 409 (CAMPAIGN_LOCKED) và dữ liệu trong DB vẫn giữ nguyên tiêu đề ban đầu.
  it.each(['SENDING', 'SENT', 'CANCELLED'] as const)(
    'refuses to edit a %s campaign (409 CAMPAIGN_LOCKED)',
    async (status) => {
      const admin = await createAdmin();
      const { id } = (await api(admin.token).create()).body.data;
      await setStatus(id, status);

      const res = await api(admin.token).patch(id, { subject: 'Đổi' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CAMPAIGN_LOCKED');
      expect((await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })).subject).toBe(
        'Mẹo tháng 11',
      );
    },
  );

  // Bối cảnh: Có 1 chiến dịch DRAFT và 1 chiến dịch đã SCHEDULED.
  // Hành động: Xóa bản DRAFT, thử xóa bản SCHEDULED và thử xóa một ID không tồn tại.
  // Kỳ vọng: Bản DRAFT xóa thành công (200, mất khỏi DB); bản SCHEDULED bị chặn (409); ID lạ trả 404.
  it('deletes a draft only', async () => {
    // Chuẩn bị dữ liệu: tạo 1 bản nháp và 1 bản đã lên lịch.
    const admin = await createAdmin();
    const draft = (await api(admin.token).create()).body.data;
    const scheduled = (await api(admin.token).create()).body.data;
    await api(admin.token).schedule(scheduled.id, { scheduledAt: inMinutes(60) });

    // Xóa bản nháp phải thành công và không còn tồn tại trong DB.
    expect((await api(admin.token).remove(draft.id)).status).toBe(200);
    expect(await prisma.newsletterCampaign.findUnique({ where: { id: draft.id } })).toBeNull();

    // Không được phép xóa chiến dịch đã lên lịch hoặc ID không tồn tại.
    const locked = await api(admin.token).remove(scheduled.id);
    expect(locked.status).toBe(409);
    expect((await api(admin.token).remove('00000000-0000-0000-0000-000000000000')).status).toBe(
      404,
    );
  });
});

// Nhóm test lên lịch gửi, dời lịch, gửi ngay và hủy lịch/dừng chiến dịch.
describe('schedule and cancel', () => {
  // Bối cảnh: Admin có 1 chiến dịch DRAFT.
  // Hành động: Lên lịch sau 30 phút → dời lịch sang 120 phút → gọi schedule với body rỗng (gửi ngay).
  // Kỳ vọng: Trạng thái chuyển sang SCHEDULED với thời gian tương ứng; khi không truyền scheduledAt thì gán xấp xỉ thời điểm hiện tại.
  it('schedules for a chosen time, reschedules, and "now" when no time is given', async () => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;

    // Lên lịch lần đầu sau 30 phút.
    const at = inMinutes(30);
    expect((await api(admin.token).schedule(id, { scheduledAt: at })).body.data).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: at,
    });

    // Dời lịch sang mốc xa hơn (120 phút).
    const later = inMinutes(120);
    expect((await api(admin.token).schedule(id, { scheduledAt: later })).body.data.scheduledAt).toBe(
      later,
    );

    // Gọi lên lịch không truyền `scheduledAt` để yêu cầu gửi ngay lập tức.
    const before = Date.now();
    const now = await api(admin.token).schedule(id, {});
    expect(now.body.data.status).toBe('SCHEDULED');
    expect(new Date(now.body.data.scheduledAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(now.body.data.scheduledAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  // Bối cảnh: Admin truyền thời điểm gửi không hợp lệ (trong quá khứ, xa hơn 90 ngày, hoặc ngày không tồn tại 30/02).
  // Hành động: Gọi API schedule với từng mốc thời gian sai.
  // Kỳ vọng: Từ chối với mã 422 và chiến dịch vẫn giữ nguyên trạng thái DRAFT trong DB.
  it.each([
    ['in the past', inMinutes(-10)],
    ['more than 90 days ahead', inMinutes(91 * 24 * 60)],
    ['not a date', '2026-02-30T10:00:00Z'],
  ])('refuses a send time %s (422)', async (_name, scheduledAt) => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;

    const res = await api(admin.token).schedule(id, { scheduledAt });

    expect(res.status).toBe(422);
    expect((await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })).status).toBe(
      'DRAFT',
    );
  });

  // Bối cảnh: Chiến dịch đã ở trạng thái SENT (đã gửi xong).
  // Hành động: Admin gọi API schedule lại chiến dịch đó.
  // Kỳ vọng: Bị từ chối với mã lỗi CAMPAIGN_LOCKED.
  it('refuses to schedule a campaign that already started', async () => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;
    await setStatus(id, 'SENT');

    expect((await api(admin.token).schedule(id, {})).body.error.code).toBe('CAMPAIGN_LOCKED');
  });

  // Bối cảnh: Chiến dịch đang ở trạng thái SCHEDULED (chưa bắt đầu gửi).
  // Hành động: Admin gọi API cancel.
  // Kỳ vọng: Chiến dịch quay về trạng thái DRAFT và xóa trống `scheduledAt`.
  it('cancelling a scheduled campaign takes it back to draft', async () => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;
    await api(admin.token).schedule(id, { scheduledAt: inMinutes(30) });

    const res = await api(admin.token).cancel(id);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'DRAFT', scheduledAt: null });
  });

  // Bối cảnh: Chiến dịch đang trong quá trình gửi (SENDING).
  // Hành động: Admin gọi API cancel để dừng khẩn cấp.
  // Kỳ vọng: Chiến dịch chuyển sang trạng thái CANCELLED và ghi nhận mốc thời gian kết thúc `finishedAt`.
  it('cancelling a campaign that is sending stops it', async () => {
    const admin = await createAdmin();
    const { id } = (await api(admin.token).create()).body.data;
    await setStatus(id, 'SENDING');

    const res = await api(admin.token).cancel(id);

    expect(res.body.data.status).toBe('CANCELLED');
    expect(res.body.data.finishedAt).not.toBeNull();
  });

  // Bối cảnh: Chiến dịch đang ở trạng thái DRAFT, SENT hoặc CANCELLED.
  // Hành động: Admin gọi API cancel.
  // Kỳ vọng: Không thể hủy nên trả về 409 với mã lỗi CAMPAIGN_LOCKED.
  it.each(['DRAFT', 'SENT', 'CANCELLED'] as const)(
    'cannot cancel a %s campaign (409)',
    async (status) => {
      const admin = await createAdmin();
      const { id } = (await api(admin.token).create()).body.data;
      if (status !== 'DRAFT') {
        await setStatus(id, status);
      }

      const res = await api(admin.token).cancel(id);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CAMPAIGN_LOCKED');
    },
  );
});

// Nhóm test chức năng gửi email thử nghiệm (test send) cho quản trị viên.
describe('test send', () => {
  // Bối cảnh: Admin đang đăng nhập và có 1 chiến dịch DRAFT (mặc định isAdvertising = true).
  // Hành động: Gọi API gửi thử (`POST /:id/test`) với SMTP transport được mock để thu thập email.
  // Kỳ vọng: Chỉ gửi đúng 1 mail tới email của admin với tiền tố `[Thử] [QC]`, không tạo bản ghi delivery và vẫn giữ trạng thái DRAFT.
  it('sends the campaign to the signed-in admin only, labelled as a test', async () => {
    // Chuẩn bị dữ liệu và gắn mock bắt email gửi đi.
    const admin = await createAdmin();
    const sent = captureMail();
    const { id } = (await api(admin.token).create()).body.data;

    // Gọi API gửi thử.
    const res = await api(admin.token).test(id);

    // Kiểm tra phản hồi, nội dung email bắt được và xác nhận không làm thay đổi dữ liệu gửi thật trong DB.
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ to: admin.email });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: admin.email, subject: '[Thử] [QC] Mẹo tháng 11' });
    expect(await prisma.newsletterDelivery.count()).toBe(0);
    expect((await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })).status).toBe(
      'DRAFT',
    );
  });

  // Bối cảnh: Máy chủ SMTP trả lỗi xác thực 535 khi gửi mail.
  // Hành động: Admin gọi API gửi thử chiến dịch.
  // Kỳ vọng: Trả về 500 với mã `MAIL_FAILED` và ẩn hoàn toàn chi tiết kỹ thuật (không lộ mã 535) ra ngoài response.
  it('reports an SMTP failure without details (500 MAIL_FAILED)', async () => {
    const admin = await createAdmin();
    captureMail(true);
    const { id } = (await api(admin.token).create()).body.data;

    const res = await api(admin.token).test(id);

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('MAIL_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('535');
  });
});

// Nhóm test luồng hủy đăng ký bản tin thông qua liên kết trong email chiến dịch và chuẩn One-Click (RFC 8058).
describe('unsubscribing from a campaign', () => {
  // Helper tạo 1 người đăng ký đã xác nhận + 1 chiến dịch đến hạn gửi, chạy worker gửi mail thật (qua mock),
  // rồi trích xuất token hủy đăng ký 64 ký tự hex từ nội dung text của email vừa gửi.
  async function sentCampaign() {
    const sub = await prisma.newsletterSubscriber.create({
      data: {
        email: 'an@example.com',
        status: 'CONFIRMED',
        consentText: NEWSLETTER_CONSENT_TEXT,
        consentAt: new Date(Date.now() - 3_600_000),
        confirmedAt: new Date(Date.now() - 3_600_000),
      },
    });
    const c = await prisma.newsletterCampaign.create({
      data: {
        subject: 'S',
        content: 'x',
        status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() - 60_000),
      },
    });
    const sent = captureMail();
    await runNewsletterTick(new Date(), { dailyLimit: 10, batchSize: 10 });
    const token = /huy-dang-ky\?token=([a-f0-9]{64})/.exec(sent[0].text)?.[1] ?? '';
    return { sub, campaignId: c.id, token };
  }

  // Helper gọi endpoint hủy đăng ký thông thường bằng JSON body chứa token.
  const unsubscribe = (token: string) =>
    call('post', '/api/v1/newsletter/unsubscribe', { brand: null }).send({ token });

  // Helper đọc bộ đếm số lượt hủy đăng ký (`unsubscribeCount`) của chiến dịch từ DB.
  const counts = async (campaignId: string) =>
    (await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaignId } }))
      .unsubscribeCount;

  // Bối cảnh: Người dùng nhận email chiến dịch có link hủy đăng ký chứa token hợp lệ.
  // Hành động: Gọi API hủy đăng ký lần 1, sau đó bấm gọi lại thêm lần 2 với cùng token (idempotent).
  // Kỳ vọng: Trạng thái chuyển sang UNSUBSCRIBED và `unsubscribeCount` của chiến dịch chỉ tăng đúng 1 lần.
  it('unsubscribes with the link of the campaign email and counts it once', async () => {
    const { sub, campaignId, token } = await sentCampaign();

    // Lần gọi đầu tiên: hủy đăng ký và tăng bộ đếm lên 1.
    expect((await unsubscribe(token)).status).toBe(200);
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      'UNSUBSCRIBED',
    );
    expect(await counts(campaignId)).toBe(1);

    // Lần gọi thứ hai với cùng token: vẫn trả 200 nhưng không tăng bộ đếm thêm nữa.
    expect((await unsubscribe(token)).status).toBe(200);
    expect(await counts(campaignId)).toBe(1);
  });

  // Bối cảnh: Người dùng hủy đăng ký bằng link từ chiến dịch cũ, sau đó chủ động đăng ký xác nhận lại ở thời điểm mới hơn.
  // Hành động: Link hủy đăng ký cũ tiếp tục bị bấm lại (ví dụ do người dùng nhầm hoặc bot quét link).
  // Kỳ vọng: API vẫn trả 200 nhưng KHÔNG làm mất trạng thái CONFIRMED mới và không cộng thêm lượt hủy.
  it('an old campaign link does not undo a later re-subscription', async () => {
    // Chuẩn bị dữ liệu: gửi chiến dịch, hủy đăng ký rồi giả lập người dùng đăng ký xác nhận lại ở tương lai (+1s).
    const { sub, campaignId, token } = await sentCampaign();
    await unsubscribe(token);
    await prisma.newsletterSubscriber.update({
      where: { id: sub.id },
      data: { status: 'CONFIRMED', confirmedAt: new Date(Date.now() + 1000) },
    });

    // Gọi lại với token cũ và đảm bảo trạng thái CONFIRMED vẫn được bảo vệ.
    expect((await unsubscribe(token)).status).toBe(200);
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      'CONFIRMED',
    );
    expect(await counts(campaignId)).toBe(1);
  });

  // Bối cảnh: Trình duyệt mail (Gmail, Apple Mail...) gửi POST dạng form `List-Unsubscribe=One-Click` theo chuẩn RFC 8058.
  // Hành động: Gọi `POST /api/v1/newsletter/one-click?token=...` kèm form body chuẩn.
  // Kỳ vọng: Trả 200, cập nhật người dùng thành UNSUBSCRIBED và ghi nhận 1 lượt hủy cho chiến dịch.
  it('one-click unsubscribe (RFC 8058) works with the form post a mail provider sends', async () => {
    const { sub, campaignId, token } = await sentCampaign();

    const res = await call('post', `/api/v1/newsletter/one-click?token=${token}`, { brand: null })
      .type('form')
      .send('List-Unsubscribe=One-Click');

    expect(res.status).toBe(200);
    expect((await prisma.newsletterSubscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      'UNSUBSCRIBED',
    );
    expect(await counts(campaignId)).toBe(1);
  });

  // Bối cảnh: Yêu cầu one-click bị thiếu query `token` hoặc truyền token 64 ký tự hex không có trong DB.
  // Hành động: Gọi POST tới endpoint one-click với hai trường hợp lỗi trên.
  // Kỳ vọng: Thiếu token trả 422 (lỗi validation); token không tồn tại trả 400.
  it('one-click refuses a missing or unknown token', async () => {
    expect(
      (
        await call('post', '/api/v1/newsletter/one-click', { brand: null })
          .type('form')
          .send('List-Unsubscribe=One-Click')
      ).status,
    ).toBe(422);
    expect(
      (
        await call('post', `/api/v1/newsletter/one-click?token=${'a'.repeat(64)}`, { brand: null })
          .type('form')
          .send('List-Unsubscribe=One-Click')
      ).status,
    ).toBe(400);
  });
});

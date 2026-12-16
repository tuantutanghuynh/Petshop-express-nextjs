// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra các hàm tiện ích cho màn hình quản trị bản tin email (`/admin/ban-tin`).
 *
 * File này kiểm chứng các quy tắc quan trọng phía frontend:
 * - Khởi tạo, nạp dữ liệu và chuẩn hoá payload cho form soạn chiến dịch (campaign).
 * - Kiểm tra hợp lệ dữ liệu form và thời gian hẹn gửi theo múi giờ Việt Nam (UTC+7).
 * - Xác định trạng thái nào được phép chỉnh sửa, nhãn hiển thị theo từng trạng thái.
 * - Chuẩn hoá lỗi trả về từ server và đồng bộ trạng thái lọc/phân trang trên URL.
 */

import { describe, expect, it } from 'vitest';
import {
  campaignBody,
  campaignState,
  campaignToForm,
  campaignsAdminHref,
  campaignsApiPath,
  emptyCampaign,
  isEditable,
  normalizeCampaignErrors,
  parseCampaignsQuery,
  scheduleBody,
  validateCampaignForm,
  validateSendAt,
} from '../lib/adminNewsletter';
import type { Campaign } from '../lib/types';

// Dữ liệu mẫu của một chiến dịch ở trạng thái đã hẹn gửi (SCHEDULED),
// kèm 1 mục nổi bật (featured) dùng chung cho nhiều test bên dưới.
const campaign: Campaign = {
  id: 'c1',
  subject: 'Mẹo tháng 11',
  status: 'SCHEDULED',
  isAdvertising: true,
  scheduledAt: '2026-11-10T01:30:00.000Z',
  startedAt: null,
  finishedAt: null,
  recipientCount: 0,
  sentCount: 0,
  failedCount: 0,
  unsubscribeCount: 0,
  createdAt: '2026-11-09T00:00:00.000Z',
  updatedAt: '2026-11-09T00:00:00.000Z',
  preheader: null,
  content: '## Chào',
  featured: [{ type: 'post', id: 'p1' }],
  featuredItems: [{ type: 'post', id: 'p1', title: 'Tẩy giun', available: false }],
};

// Mốc thời gian hiện tại cố định (00:00 UTC = 07:00 sáng giờ Việt Nam ngày 10/11/2026)
// để kết quả kiểm tra thời gian hẹn gửi luôn ổn định, không phụ thuộc đồng hồ máy.
const NOW = new Date('2026-11-10T00:00:00.000Z');

// Nhóm test kiểm tra toàn bộ vòng đời form chiến dịch: tạo mới, nạp từ server, tạo payload gửi lên và validate.
describe('campaign form', () => {
  // Bối cảnh: mở form tạo mới chiến dịch → gọi emptyCampaign() →
  // Mong đợi: các ô chữ rỗng, mặc định bật quảng cáo (isAdvertising: true) và gửi ngay (sendAt: '').
  it('starts empty, advertising on, sending now', () => {
    expect(emptyCampaign()).toEqual({
      subject: '',
      preheader: '',
      content: '',
      isAdvertising: true,
      featured: [],
      sendAt: '',
    });
  });

  // Bối cảnh: nạp dữ liệu chiến dịch từ API vào form → gọi campaignToForm() →
  // Mong đợi: đổi scheduledAt từ UTC sang giờ Việt Nam (+7h), giữ danh sách mục nổi bật có tiêu đề,
  // và để sendAt rỗng nếu là bản nháp không có lịch gửi.
  it('loads a campaign, its send time in Vietnam time and the featured names', () => {
    expect(campaignToForm(campaign)).toEqual({
      subject: 'Mẹo tháng 11',
      preheader: '',
      content: '## Chào',
      isAdvertising: true,
      sendAt: '2026-11-10T08:30',
      featured: [{ type: 'post', id: 'p1', title: 'Tẩy giun', available: false }],
    });
    expect(campaignToForm({ ...campaign, status: 'DRAFT', scheduledAt: null }).sendAt).toBe('');
  });

  // Bối cảnh: form có khoảng trắng thừa ở tiêu đề, preheader toàn khoảng trắng và featured có thêm metadata hiển thị
  // → gọi campaignBody() →
  // Mong đợi: trim tiêu đề, chuyển preheader rỗng thành null, và chỉ gửi cặp { type, id } của featured lên API.
  it('sends trimmed text, null for an empty preheader, and only type + id of featured items', () => {
    expect(
      campaignBody({
        ...campaignToForm(campaign),
        subject: '  Mẹo  ',
        preheader: '   ',
      }),
    ).toEqual({
      subject: 'Mẹo',
      preheader: null,
      content: '## Chào',
      isAdvertising: true,
      featured: [{ type: 'post', id: 'p1' }],
    });
  });

  // Bối cảnh: từng trường hợp dữ liệu không hợp lệ (rỗng hoặc vượt giới hạn ký tự ở subject, preheader, content)
  // → gọi validateCampaignForm() →
  // Mong đợi: trả về đúng thông báo lỗi tiếng Việt tương ứng với từng trường.
  it.each([
    [{ subject: ' ' }, 'subject', 'Nhập tiêu đề email'],
    [{ subject: 'x'.repeat(151) }, 'subject', 'Tối đa 150 ký tự'],
    [{ preheader: 'x'.repeat(151) }, 'preheader', 'Tối đa 150 ký tự'],
    [{ content: '  ' }, 'content', 'Nhập nội dung'],
    [{ content: 'x'.repeat(20_001) }, 'content', 'Tối đa 20.000 ký tự'],
  ])('refuses %j', (patch, field, message) => {
    expect(
      validateCampaignForm({ ...emptyCampaign(), subject: 'S', content: 'C', ...patch })[field],
    ).toBe(message);
  });

  // Bối cảnh: form có đủ tiêu đề và nội dung hợp lệ → gọi validateCampaignForm() →
  // Mong đợi: trả về object rỗng (không có lỗi nào).
  it('accepts a valid form', () => {
    expect(validateCampaignForm({ ...emptyCampaign(), subject: 'S', content: 'C' })).toEqual({});
  });
});

// Nhóm test kiểm tra logic nhập và kiểm duyệt thời gian hẹn gửi email (sendAt).
describe('send time', () => {
  // Bối cảnh: người dùng bỏ trống giờ gửi (gửi ngay) hoặc chọn giờ theo múi giờ Việt Nam
  // → gọi validateSendAt() và scheduleBody() →
  // Mong đợi: bỏ trống thì hợp lệ và gửi body rỗng {}; có giờ Việt Nam thì quy đổi chính xác sang ISO UTC.
  it('is optional (send now) and read in Vietnam time', () => {
    expect(validateSendAt('', NOW)).toBeNull();
    expect(scheduleBody('')).toEqual({});
    expect(scheduleBody('2026-11-10T08:30')).toEqual({
      scheduledAt: '2026-11-10T01:30:00.000Z',
    });
  });

  // Bối cảnh: ngày không tồn tại (30/02), giờ trong quá khứ (06:00 VN = 23:00 UTC hôm trước), hoặc quá 90 ngày
  // → gọi validateSendAt() →
  // Mong đợi: từ chối với đúng thông báo lỗi tương ứng.
  it.each([
    ['2026-02-30T10:00', 'Ngày giờ không hợp lệ'],
    // 06:00 giờ Việt Nam tương ứng 23:00 UTC ngày hôm trước, nhỏ hơn NOW (00:00 UTC)
    ['2026-11-10T06:00', 'Giờ gửi đã qua'],
    ['2027-03-01T08:00', 'Chỉ hẹn trong vòng 90 ngày'],
  ])('refuses %s', (local, message) => {
    expect(validateSendAt(local, NOW)).toBe(message);
  });

  // Bối cảnh: chọn giờ muộn hơn thời điểm hiện tại trong cùng ngày (09:00 VN > 07:00 VN)
  // → gọi validateSendAt() → Mong đợi: hợp lệ (trả về null).
  it('accepts a time later today', () => {
    expect(validateSendAt('2026-11-10T09:00', NOW)).toBeNull();
  });
});

// Nhóm test kiểm tra quyền chỉnh sửa và nhãn hiển thị trạng thái của chiến dịch.
describe('state', () => {
  // Bối cảnh: duyệt qua cả 5 trạng thái có thể có của chiến dịch → gọi isEditable() →
  // Mong đợi: chỉ DRAFT và SCHEDULED được sửa; SENDING, SENT, CANCELLED đều bị khoá.
  it('only drafts and scheduled campaigns can be edited', () => {
    expect(
      (['DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED'] as const).map(isEditable),
    ).toEqual([true, true, false, false, false]);
  });

  // Bối cảnh: chiến dịch ở từng trạng thái khác nhau kèm mốc thời gian liên quan → gọi campaignState() →
  // Mong đợi: trả về nhãn tiếng Việt và chuỗi thời gian (đã đổi sang giờ VN) tương ứng với mốc quan trọng nhất.
  it('describes each status with a label and the time that matters', () => {
    expect(campaignState({ ...campaign, status: 'DRAFT', scheduledAt: null })).toEqual({
      label: 'Nháp',
      when: 'Tạo 07:00 09/11/2026',
    });
    expect(campaignState(campaign)).toEqual({
      label: 'Đã hẹn',
      when: 'Gửi lúc 08:30 10/11/2026',
    });
    expect(
      campaignState({ ...campaign, status: 'SENDING', startedAt: '2026-11-10T01:30:00.000Z' }),
    ).toEqual({
      label: 'Đang gửi',
      when: 'Bắt đầu 08:30 10/11/2026',
    });
    expect(
      campaignState({ ...campaign, status: 'SENT', finishedAt: '2026-11-10T02:00:00.000Z' }),
    ).toEqual({
      label: 'Đã gửi',
      when: 'Xong 09:00 10/11/2026',
    });
    expect(
      campaignState({ ...campaign, status: 'CANCELLED', finishedAt: '2026-11-10T02:00:00.000Z' }),
    ).toEqual({
      label: 'Đã dừng',
      when: 'Dừng 09:00 10/11/2026',
    });
  });
});

// Nhóm test kiểm tra chuẩn hoá key lỗi trả về từ backend để hiển thị đúng vị trí trên form.
describe('server errors', () => {
  // Bối cảnh: server trả về lỗi lồng trong mảng như 'featured[0].type' cùng lỗi trường thường 'subject'
  // → gọi normalizeCampaignErrors() →
  // Mong đợi: gom mọi lỗi của mảng featured[...] về chung key 'featured' để gắn vào bộ chọn mục nổi bật.
  it('puts every featured[…] error on the picker', () => {
    expect(
      normalizeCampaignErrors({ 'featured[0].type': 'Loại không hợp lệ', subject: 'x' }),
    ).toEqual({
      featured: 'Loại không hợp lệ',
      subject: 'x',
    });
  });
});

// Nhóm test kiểm tra đọc/ghi query string trên URL và tạo đường dẫn API cho trang danh sách chiến dịch.
describe('list URL state', () => {
  // Bối cảnh: URL chứa tab & page hợp lệ hoặc chứa giá trị rác (tab lạ, page âm)
  // → gọi parseCampaignsQuery() →
  // Mong đợi: giữ giá trị hợp lệ và tự động fallback về mặc định { tab: 'all', page: 1 } khi gặp rác.
  it('reads tab and page from the URL, ignoring junk', () => {
    expect(parseCampaignsQuery(new URLSearchParams('tab=SENT&page=3'))).toEqual({
      tab: 'SENT',
      page: 3,
    });
    expect(parseCampaignsQuery(new URLSearchParams('tab=hack&page=-1'))).toEqual({
      tab: 'all',
      page: 1,
    });
  });

  // Bối cảnh: trạng thái danh sách mặc định hoặc đang lọc theo tab/trang cụ thể
  // → gọi campaignsAdminHref() và campaignsApiPath() →
  // Mong đợi: URL trình duyệt lược bỏ tham số mặc định cho gọn, còn đường dẫn API luôn gắn page, pageSize và status (nếu có).
  it('writes the admin URL and the API path', () => {
    expect(campaignsAdminHref({ tab: 'all', page: 1 })).toBe('/admin/ban-tin');
    expect(campaignsAdminHref({ tab: 'DRAFT', page: 2 })).toBe('/admin/ban-tin?tab=DRAFT&page=2');
    expect(campaignsApiPath({ tab: 'all', page: 1 })).toBe(
      '/newsletter/campaigns?page=1&pageSize=20',
    );
    expect(campaignsApiPath({ tab: 'SCHEDULED', page: 2 })).toBe(
      '/newsletter/campaigns?page=2&pageSize=20&status=SCHEDULED',
    );
  });
});

// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử lớp xác thực đầu vào (validation) và phân quyền của các API bản tin (Newsletter).
 * Các test trong file này tập trung vào những kịch bản bị chặn ngay trước khi chạm database:
 * kiểm tra dữ liệu đăng ký, token xác nhận/hủy đăng ký, và quyền truy cập endpoint quản trị.
 * Mỗi request dùng một IP mới qua `freshIp()` để tránh chạm giới hạn 5 request/IP của rate limiter.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { bearer, freshIp, tokenFor } from './helpers';

// Hàm tiện ích gửi POST tới đường dẫn con của /api/v1/newsletter kèm một IP ngẫu nhiên mới
const post = (path: string, body: object) =>
  request(app)
    .post(`/api/v1/newsletter${path}`)
    .set('X-Forwarded-For', freshIp())
    .send(body);

// Nhóm kiểm thử dữ liệu đầu vào cho endpoint đăng ký nhận bản tin (POST /subscribe)
describe('subscribe input', () => {
  // Đầu vào: payload thiếu sự đồng ý, kiểu consent sai, email sai định dạng, email dạng mảng hoặc quá dài
  // Hành động: gửi POST /api/v1/newsletter/subscribe
  // Kỳ vọng: từ chối với mã 422 và mã lỗi chuẩn VALIDATION_ERROR
  it.each([
    ['no consent', { email: 'an@example.com' }],
    ['consent not true', { email: 'an@example.com', consent: 'yes' }],
    ['bad email', { email: 'an@', consent: true }],
    ['email as array', { email: ['an@example.com'], consent: true }],
    ['email too long', { email: `${'a'.repeat(250)}@x.vn`, consent: true }],
  ])('refuses %s with 422', async (_label, body) => {
    const res = await post('/subscribe', body);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

// Nhóm kiểm thử tham số token cho hai endpoint xác nhận (/confirm) và hủy đăng ký (/unsubscribe)
describe('token input', () => {
  // Đầu vào: body rỗng (thiếu token) hoặc token có kiểu mảng thay vì chuỗi
  // Hành động: gửi POST lần lượt tới /confirm và /unsubscribe
  // Kỳ vọng: cả hai trường hợp đều bị từ chối với mã trạng thái 422
  it.each(['/confirm', '/unsubscribe'])(
    '%s refuses a missing or non-string token with 422',
    async (path) => {
      expect((await post(path, {})).status).toBe(422);
      expect((await post(path, { token: ['x'] })).status).toBe(422);
    },
  );
});

// Nhóm kiểm thử xác thực, phân quyền admin và kiểm tra bộ lọc trên các endpoint quản trị newsletter
describe('admin endpoints', () => {
  // Danh sách các endpoint quản trị danh sách người đăng ký cần bảo vệ
  const admin = [
    ['get', '/api/v1/newsletter/subscribers'],
    ['get', '/api/v1/newsletter/subscribers/export'],
    ['delete', '/api/v1/newsletter/subscribers/abc'],
  ] as const;

  // Đầu vào: request không đính kèm JWT token
  // Hành động: gọi từng endpoint quản trị newsletter
  // Kỳ vọng: trả về 401 (chưa đăng nhập)
  it.each(admin)('%s %s needs a token', async (method, url) => {
    expect((await request(app)[method](url)).status).toBe(401);
  });

  // Đầu vào: request đính kèm token có vai trò customer (không phải admin)
  // Hành động: gọi từng endpoint quản trị newsletter
  // Kỳ vọng: trả về 403 (không đủ quyền truy cập)
  it.each(admin)('%s %s is admin only', async (method, url) => {
    expect(
      (await request(app)[method](url).set(bearer(tokenFor('customer')))).status,
    ).toBe(403);
  });

  // Đầu vào: admin hợp lệ nhưng truyền query filter status=ALL không nằm trong danh sách cho phép
  // Hành động: gửi GET /api/v1/newsletter/subscribers?status=ALL
  // Kỳ vọng: bị chặn ở bước validation với mã 422
  it('refuses an unknown status filter with 422', async () => {
    const res = await request(app)
      .get('/api/v1/newsletter/subscribers?status=ALL')
      .set(bearer(tokenFor('admin')));

    expect(res.status).toBe(422);
  });
});

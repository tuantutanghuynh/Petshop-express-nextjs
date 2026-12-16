// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../app';
import {
  adminToken,
  algNoneToken,
  customerToken,
  expiredToken,
  forgedToken,
} from './helpers/tokens';

/**
 * Kiểm thử hệ thống bảo vệ quyền truy cập cho các API quản trị (Admin):
 * - Xác thực (401): chặn request không có token, sai định dạng, hết hạn, giả mạo, hoặc alg=none.
 * - Phân quyền (403): chặn tài khoản customer gọi vào toàn bộ danh sách endpoint admin.
 * - Vòng đời token: xác nhận access token có hiệu lực và tự hết hạn sau 15 phút TTL.
 * - Validation đầu vào admin (422): đảm bảo dữ liệu sản phẩm và bài viết sai đều bị chặn sớm.
 *
 * Tất cả middleware auth và validator chạy trước controller nên bộ test không cần database.
 */

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

// Danh sách các endpoint được bảo vệ bởi cặp middleware authenticate + requireRole('admin').
// Cả hai middleware đều chạy trước validation và controller nên không chạm tới database.
const ADMIN_ENDPOINTS: Array<[Method, string]> = [
  ['get', '/api/v1/blog/admin/list'],
  ['get', '/api/v1/blog/admin/some-id'],
  ['get', '/api/v1/newsletter/campaigns'],
  ['post', '/api/v1/newsletter/campaigns'],
  ['get', '/api/v1/newsletter/campaigns/some-id'],
  ['patch', '/api/v1/newsletter/campaigns/some-id'],
  ['delete', '/api/v1/newsletter/campaigns/some-id'],
  ['post', '/api/v1/newsletter/campaigns/some-id/schedule'],
  ['post', '/api/v1/newsletter/campaigns/some-id/cancel'],
  ['post', '/api/v1/newsletter/campaigns/some-id/test'],
  ['post', '/api/v1/blog'],
  ['patch', '/api/v1/blog/some-id'],
  ['delete', '/api/v1/blog/some-id'],
  ['get', '/api/v1/products/admin/list'],
  ['post', '/api/v1/products'],
  ['post', '/api/v1/products/some-id/variants'],
  ['patch', '/api/v1/products/some-id'],
  ['put', '/api/v1/products/some-id/related'],
  ['get', '/api/v1/reviews/admin'],
  ['get', '/api/v1/reviews/admin/pending-count'],
  ['post', '/api/v1/reviews/admin/some-id/approve'],
  ['post', '/api/v1/reviews/admin/some-id/hide'],
  ['patch', '/api/v1/reviews/admin/some-id/reply'],
  ['patch', '/api/v1/products/variants/some-id'],
  ['delete', '/api/v1/products/some-id'],
  ['delete', '/api/v1/products/variants/some-id'],
  ['post', '/api/v1/products/some-id/images'],
  ['delete', '/api/v1/products/images/some-id'],
  ['post', '/api/v1/uploads/image'],
  ['patch', '/api/v1/settings'],
  ['get', '/api/v1/contact/admin/list'],
  ['patch', '/api/v1/contact/admin/some-id/read'],
  ['delete', '/api/v1/contact/admin/some-id'],
  ['delete', '/api/v1/gallery/some-id'],
  ['post', '/api/v1/categories/some-id/attributes'],
  ['delete', '/api/v1/categories/some-id/attributes/attr-id'],
  ['get', '/api/v1/quote-requests/admin/anything'],
];

// Helper gửi request tới app theo method và path
const send = (method: Method, path: string) => request(app)[method](path);

// Nhóm test xác thực (401): kiểm tra mọi trường hợp thiếu hoặc sai thông tin JWT
describe('authentication (401)', () => {
  // Không gửi token → gọi từng endpoint admin → trả về 401 cùng mã lỗi UNAUTHENTICATED
  it.each(ADMIN_ENDPOINTS)(
    '%s %s rejects a request without a token',
    async (method, path) => {
      const res = await send(method, path);
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        data: null,
        error: { code: 'UNAUTHENTICATED' },
      });
    },
  );

  // Không đăng nhập nhưng có header X-Brand-Slug → gọi /quote-requests/mine → phải trả 401 trước khi tra cứu brand.
  // Vì test không có DB, nếu middleware tra brand chạy trước kiểm tra token thì sẽ nổ 500.
  it('asks for a sign-in before looking up the shop on "my quotes"', async () => {
    const res = await send('get', '/api/v1/quote-requests/mine').set(
      'X-Brand-Slug',
      'petshop',
    );
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  // Header Authorization sai cấu trúc (Basic, thiếu token, chữ thường, rác, rỗng, SQLi) → gọi API admin → trả về 401
  it.each([
    ['wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['scheme without token', 'Bearer'],
    ['lower-case scheme', `bearer ${'x'}`],
    ['garbage token', 'Bearer not.a.jwt'],
    ['empty header value', ''],
    ['token with SQL', "Bearer ' OR 1=1 --"],
  ])('rejects %s', async (_name, header) => {
    const res = await request(app)
      .get('/api/v1/blog/admin/list')
      .set('Authorization', header);
    expect(res.status).toBe(401);
  });

  // Token hết hạn, ký sai secret hoặc alg=none → gọi API admin → trả về 401 UNAUTHENTICATED
  it.each([
    ['expired', expiredToken],
    ['signed with a different secret', forgedToken],
    ['alg=none', algNoneToken],
  ])('rejects a token that is %s', async (_name, make) => {
    const res = await request(app)
      .get('/api/v1/blog/admin/list')
      .set('Authorization', `Bearer ${make()}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  // So sánh thông báo lỗi giữa token giả mạo và token hết hạn → phải giống hệt nhau để tránh lộ thông tin (no oracle)
  it('gives the same answer for a forged and an expired token (no oracle)', async () => {
    const a = await request(app)
      .get('/api/v1/blog/admin/list')
      .set('Authorization', `Bearer ${forgedToken()}`);
    const b = await request(app)
      .get('/api/v1/blog/admin/list')
      .set('Authorization', `Bearer ${expiredToken()}`);
    expect(a.body.error.message).toBe(b.body.error.message);
  });
});

// Nhóm test phân quyền (403): tài khoản customer hợp lệ vẫn bị chặn trên mọi endpoint admin
describe('authorisation (403)', () => {
  // Dùng token customer hợp lệ → gọi từng endpoint admin → trả về 403 FORBIDDEN
  it.each(ADMIN_ENDPOINTS)(
    '%s %s rejects a customer token',
    async (method, path) => {
      const res = await send(method, path).set(
        'Authorization',
        `Bearer ${customerToken()}`,
      );
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({
        data: null,
        error: { code: 'FORBIDDEN' },
      });
    },
  );
});

// Nhóm test thời hạn sống (TTL) của access token bằng đồng hồ giả lập
describe('token lifetime', () => {
  // Khôi phục đồng hồ thật sau mỗi test để không ảnh hưởng các test khác
  afterEach(() => {
    vi.useRealTimers();
  });

  // Tạo admin token mới → gọi API khi còn hạn (qua được auth tới 422) → tua đồng hồ quá 15 phút 1 giây → bị từ chối 401
  it('accepts a fresh admin token and rejects it one second after the 15 minute TTL', async () => {
    // Bước 1: Tạo token admin mới phát hành
    const token = adminToken();

    // Bước 2: Token hợp lệ sẽ đi qua authenticate và requireRole; body rỗng bị chặn ở validator (422),
    // chứng minh bước xác thực đã thành công mà không cần chạm database.
    const fresh = await request(app)
      .post('/api/v1/blog')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(fresh.status).toBe(422);

    // Bước 3: Chỉ fake riêng Date để socket và timer nội bộ của supertest vẫn chạy bình thường,
    // tua thời gian tiến thêm 15 phút + 1 giây rồi gửi lại request → phải trả về 401.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: Date.now() + 15 * 60 * 1000 + 1000,
    });
    const late = await request(app)
      .post('/api/v1/blog')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(late.status).toBe(401);
  });
});

// Nhóm test validation dữ liệu đầu vào (422) cho các API tạo sản phẩm và bài viết của admin
describe('admin input validation (422)', () => {
  // Helper gửi POST với quyền admin
  const asAdmin = (path: string) =>
    request(app).post(path).set('Authorization', `Bearer ${adminToken()}`);

  // Dữ liệu biến thể và sản phẩm mẫu hợp lệ để thay từng field lỗi trong từng test case
  const variant = { sku: 'SKU-1', price: 1000 };
  const product = {
    categoryId: 'c',
    name: 'n',
    slug: 's',
    variants: [variant],
  };

  // Biến thể sản phẩm có giá không hợp lệ (âm, số thập phân, chuỗi, null, vượt MAX_SAFE_INTEGER) → trả về 422
  it.each([
    ['negative price', -1],
    ['decimal price', 10.5],
    ['string price', 'cheap'],
    ['null price', null],
    ['price beyond MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER + 2],
  ])('rejects a product variant with %s', async (_name, price) => {
    const res = await asAdmin('/api/v1/products').send({
      ...product,
      variants: [{ ...variant, price }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  // Dữ liệu sản phẩm thiếu hoặc sai cấu trúc (rỗng variants, sai kiểu, thiếu tên, status lạ, tồn kho âm) → trả về 422
  it.each([
    ['no variants', { ...product, variants: [] }],
    ['variants not an array', { ...product, variants: 'x' }],
    ['missing name', { ...product, name: '' }],
    ['unknown status', { ...product, status: 'hacked' }],
    [
      'negative stock',
      { ...product, variants: [{ ...variant, stockQuantity: -5 }] },
    ],
  ])('rejects a product with %s', async (_name, body) => {
    expect((await asAdmin('/api/v1/products').send(body)).status).toBe(422);
  });

  // Dữ liệu bài viết blog thiếu tiêu đề, trạng thái không hợp lệ hoặc nội dung rỗng → trả về 422
  it.each([
    ['missing title', { slug: 's', content: 'c' }],
    [
      'unknown status',
      { title: 't', slug: 's', content: 'c', status: 'archived' },
    ],
    ['empty content', { title: 't', slug: 's', content: '' }],
  ])('rejects a blog post with %s', async (_name, body) => {
    expect((await asAdmin('/api/v1/blog').send(body)).status).toBe(422);
  });
});

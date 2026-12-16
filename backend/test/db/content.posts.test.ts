// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { call } from './helpers/http';
import { createAdmin, createUser } from './helpers/factories';

// =============================================================================================
// Bộ test cho tính năng quản lý bài viết phía admin (theo spec 2026-11-10):
// - Lấy chi tiết 1 bài viết ở bất kỳ trạng thái nào (kể cả nháp) phục vụ màn hình chỉnh sửa,
//   kèm kiểm tra phân quyền truy cập.
// - Khoá slug của bài viết đã xuất bản để tránh làm gãy URL/SEO đã công khai.
// - Kiểm tra quy tắc độ dài và định dạng cho mọi trường văn bản khi tạo mới và cập nhật.
// =============================================================================================

// Hàm tạo dữ liệu bài viết mẫu để dùng chung giữa các test.
const post = (slug: string, extra: Record<string, unknown> = {}) => ({
  title: 'Lịch tẩy giun cho mèo',
  slug,
  content: '# Nội dung',
  ...extra,
});

// Helper gọi API tạo bài viết bằng quyền admin và trả về `{ id, slug }` của bài vừa tạo.
const create = async (token: string, slug: string, extra: Record<string, unknown> = {}) =>
  (
    await call('post', '/api/v1/blog', { token, brand: null }).send(post(slug, extra))
  ).body.data as { id: string; slug: string };

// Helper gọi API cập nhật (PATCH) bài viết theo id.
const patch = (token: string, id: string, body: Record<string, unknown>) =>
  call('patch', `/api/v1/blog/${id}`, { token, brand: null }).send(body);

// Nhóm kịch bản kiểm thử endpoint xem chi tiết bài viết dành cho admin (GET /blog/admin/:id).
describe('GET /blog/admin/:id', () => {
  // Bối cảnh: Admin vừa tạo 1 bài viết ở trạng thái nháp ('nhap').
  // Hành động: Admin gọi GET /api/v1/blog/admin/:id để lấy dữ liệu đổ vào form sửa.
  // Kết quả: Trả về 200 với đầy đủ id, slug, status = 'draft', content và thông tin tác giả chỉ gồm fullName, id.
  it('gives the admin a draft with its content, category and author', async () => {
    const admin = await createAdmin();
    const { id } = await create(admin.token, 'nhap');

    const res = await call('get', `/api/v1/blog/admin/${id}`, {
      token: admin.token,
      brand: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id,
      slug: 'nhap',
      status: 'draft',
      content: '# Nội dung',
    });
    expect(Object.keys(res.body.data.author).sort()).toEqual(['fullName', 'id']);
  });

  // Bối cảnh: Có 1 bài viết nháp thuộc quản lý của admin và 1 tài khoản khách hàng thường.
  // Hành động: Gọi GET /blog/admin/:id lần lượt không có token, bằng token customer, và bằng token admin với ID không tồn tại.
  // Kết quả: Không token -> 401; customer -> 403; ID không tồn tại -> 404 kèm mã lỗi POST_NOT_FOUND.
  it('is 401 without a token, 403 for a customer, 404 for an unknown id', async () => {
    const admin = await createAdmin();
    const customer = await createUser();
    const { id } = await create(admin.token, 'rieng');

    expect((await call('get', `/api/v1/blog/admin/${id}`, { brand: null })).status).toBe(401);
    expect(
      (await call('get', `/api/v1/blog/admin/${id}`, { token: customer.token, brand: null }))
        .status,
    ).toBe(403);

    const missing = await call('get', '/api/v1/blog/admin/00000000-0000-0000-0000-000000000000', {
      token: admin.token,
      brand: null,
    });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('POST_NOT_FOUND');
  });
});

// Nhóm kịch bản kiểm thử quy tắc khoá slug đối với bài viết đã xuất bản và cho phép đổi slug với bản nháp.
describe('slug of a published post', () => {
  // Bối cảnh: Bài viết 'da-dang' đã được xuất bản (status = 'published').
  // Hành động: Admin gọi PATCH cố đổi slug sang 'duong-dan-moi'.
  // Kết quả: Bị chặn với mã 409 SLUG_LOCKED và đường dẫn công khai cũ '/api/v1/blog/da-dang' vẫn hoạt động (200).
  it('cannot change (409 SLUG_LOCKED) and stays as it was', async () => {
    const admin = await createAdmin();
    const { id } = await create(admin.token, 'da-dang', { status: 'published' });

    const res = await patch(admin.token, id, { slug: 'duong-dan-moi' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLUG_LOCKED');
    expect((await call('get', '/api/v1/blog/da-dang', { brand: null })).status).toBe(200);
  });

  // Bối cảnh: Bài viết 'giu-nguyen' đã xuất bản; form sửa gửi lên cả slug cũ lẫn tiêu đề mới.
  // Hành động: Admin gọi PATCH với slug giữ nguyên 'giu-nguyen' và title mới.
  // Kết quả: Cập nhật thành công (200) với tiêu đề mới (không bị báo lỗi SLUG_LOCKED vì slug không đổi).
  it('can be sent unchanged with other edits', async () => {
    const admin = await createAdmin();
    const { id } = await create(admin.token, 'giu-nguyen', { status: 'published' });

    const res = await patch(admin.token, id, { slug: 'giu-nguyen', title: 'Tiêu đề mới' });

    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Tiêu đề mới');
  });

  // Bối cảnh: Bài viết 'ban-nhap' vẫn đang ở trạng thái bản nháp (chưa xuất bản).
  // Hành động: Admin gọi PATCH đổi slug sang 'ban-nhap-moi'.
  // Kết quả: Cho phép đổi slug thành công (200) vì URL chưa được công khai ra ngoài.
  it('of a draft can still change', async () => {
    const admin = await createAdmin();
    const { id } = await create(admin.token, 'ban-nhap');

    const res = await patch(admin.token, id, { slug: 'ban-nhap-moi' });

    expect(res.status).toBe(200);
    expect(res.body.data.slug).toBe('ban-nhap-moi');
  });
});

// Nhóm kịch bản kiểm thử giới hạn độ dài tối đa và định dạng các trường văn bản của bài viết.
describe('length and format rules', () => {
  // Bối cảnh: Dữ liệu bài viết vượt quá giới hạn ký tự (title > 200, excerpt > 500, seoTitle > 70, seoDescription > 160) hoặc slug chứa khoảng trắng/chữ hoa.
  // Hành động: Gửi từng trường hợp vi phạm vào cả API tạo mới (POST) và API chỉnh sửa (PATCH).
  // Kết quả: Cả tạo mới lẫn chỉnh sửa đều bị từ chối với mã 422.
  it.each([
    ['title over 200', { title: 'a'.repeat(201) }],
    ['slug with spaces and capitals', { slug: 'Bad Slug' }],
    ['excerpt over 500', { excerpt: 'a'.repeat(501) }],
    ['seoTitle over 70', { seoTitle: 'a'.repeat(71) }],
    ['seoDescription over 160', { seoDescription: 'a'.repeat(161) }],
  ])('rejects %s with 422 on create and on edit', async (_name, bad) => {
    const admin = await createAdmin();

    // Kiểm tra lúc tạo mới (POST)
    const created = await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
      post('hop-le', bad),
    );
    expect(created.status).toBe(422);

    // Tạo một bài hợp lệ trước, sau đó kiểm tra lúc chỉnh sửa (PATCH)
    const { id } = await create(admin.token, 'de-sua');
    expect((await patch(admin.token, id, bad)).status).toBe(422);
  });

  // Bối cảnh: Tất cả các trường văn bản đều nằm đúng ngưỡng độ dài tối đa cho phép (title=200, excerpt=500, seoTitle=70, seoDescription=160).
  // Hành động: Admin gọi POST /api/v1/blog.
  // Kết quả: Chấp nhận và tạo bài viết thành công (201) — xác nhận điều kiện biên dùng `<=` thay vì `<`.
  it('accepts every field at its maximum length', async () => {
    const admin = await createAdmin();

    const res = await call('post', '/api/v1/blog', { token: admin.token, brand: null }).send(
      post('toi-da', {
        title: 'a'.repeat(200),
        excerpt: 'a'.repeat(500),
        seoTitle: 'a'.repeat(70),
        seoDescription: 'a'.repeat(160),
      }),
    );

    expect(res.status).toBe(201);
  });
});

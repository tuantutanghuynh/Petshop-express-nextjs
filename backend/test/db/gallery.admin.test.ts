// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử bộ API quản lý thư viện ảnh (Gallery) dành cho Admin (theo spec 2026-11-10).
 *
 * Bao gồm các luồng chính:
 * - Tạo mới, chỉnh sửa toàn bộ thông tin và xoá ảnh.
 * - Kiểm soát phân quyền: chỉ admin mới được sửa/xoá, khách hàng thường bị chặn (403).
 * - Kiểm tra quy tắc độ dài và giá trị biên của văn bản đi kèm ảnh
 *   (`altText` phục vụ trình đọc màn hình/SEO ảnh, `title`, `imageUrl`).
 */
import { describe, expect, it } from 'vitest';
import { call } from './helpers/http';
import { createAdmin, createUser } from './helpers/factories';

// Tạo payload ảnh hợp lệ mặc định, cho phép ghi đè từng trường cần kiểm thử
const photo = (extra: Record<string, unknown> = {}) => ({
  imageUrl: 'https://res.cloudinary.com/demo/meo.jpg',
  altText: 'Mèo con nằm ngủ',
  ...extra,
});

// Helper gọi API tạo nhanh 1 ảnh gallery và trả về id (brand: null vì gallery dùng chung toàn hệ thống)
const create = async (token: string, extra: Record<string, unknown> = {}) =>
  (
    await call('post', '/api/v1/gallery', { token, brand: null }).send(
      photo(extra),
    )
  ).body.data as { id: string };

// Nhóm kiểm thử: các thao tác CRUD, phân quyền và validation cho thư viện ảnh của admin
describe('gallery (admin)', () => {
  // Bối cảnh: admin tạo mới một ảnh có tiêu đề 'Bé Miu'.
  // Hành động: admin sửa toàn bộ các trường của ảnh, xoá ảnh, rồi thử lấy lại và xoá lại lần nữa.
  // Kết quả mong đợi: cập nhật thành công (200) với dữ liệu mới, xoá thành công (200),
  // sau khi xoá cả GET và DELETE đều trả về 404.
  it('creates, edits every field, then deletes a photo', async () => {
    // Chuẩn bị tài khoản admin và tạo ảnh ban đầu
    const admin = await createAdmin();
    const { id } = await create(admin.token, { title: 'Bé Miu' });

    // Cập nhật toàn bộ các trường của ảnh và kiểm tra dữ liệu trả về
    const edited = await call('put', `/api/v1/gallery/${id}`, {
      token: admin.token,
      brand: null,
    }).send({
      imageUrl: 'https://res.cloudinary.com/demo/cho.jpg',
      altText: 'Chó con chạy',
      title: 'Bé Cún',
    });

    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({
      imageUrl: 'https://res.cloudinary.com/demo/cho.jpg',
      altText: 'Chó con chạy',
      title: 'Bé Cún',
    });

    // Xoá ảnh thành công, sau đó kiểm tra GET và DELETE lại đều báo không tìm thấy (404)
    expect(
      (
        await call('delete', `/api/v1/gallery/${id}`, {
          token: admin.token,
          brand: null,
        })
      ).status,
    ).toBe(200);
    expect(
      (await call('get', `/api/v1/gallery/${id}`, { brand: null })).status,
    ).toBe(404);
    expect(
      (
        await call('delete', `/api/v1/gallery/${id}`, {
          token: admin.token,
          brand: null,
        })
      ).status,
    ).toBe(404);
  });

  // Bối cảnh: admin tạo sẵn một ảnh, tồn tại một tài khoản khách hàng thường.
  // Hành động: khách hàng gửi yêu cầu sửa (PUT) và xoá (DELETE) ảnh đó.
  // Kết quả mong đợi: cả hai thao tác đều bị từ chối với mã 403 Forbidden.
  it('a customer can neither edit nor delete (403)', async () => {
    // Chuẩn bị tài khoản admin, tài khoản khách hàng và 1 ảnh mẫu
    const admin = await createAdmin();
    const customer = await createUser();
    const { id } = await create(admin.token);

    // Khách hàng không có quyền sửa hoặc xoá ảnh trong gallery
    expect(
      (
        await call('put', `/api/v1/gallery/${id}`, {
          token: customer.token,
          brand: null,
        }).send(photo())
      ).status,
    ).toBe(403);
    expect(
      (
        await call('delete', `/api/v1/gallery/${id}`, {
          token: customer.token,
          brand: null,
        })
      ).status,
    ).toBe(403);
  });

  // Bối cảnh: danh sách các dữ liệu đầu vào vi phạm quy tắc độ dài hoặc bị bỏ trống
  // (altText > 200 ký tự, altText chỉ có khoảng trắng, title > 120 ký tự, imageUrl > 500 ký tự).
  // Hành động: admin gửi từng dữ liệu lỗi ở cả API tạo mới (POST) và cập nhật (PUT).
  // Kết quả mong đợi: tất cả đều bị từ chối với mã lỗi validation 422.
  it.each([
    ['alt over 200', { altText: 'a'.repeat(201) }],
    ['blank alt', { altText: '   ' }],
    ['title over 120', { title: 'a'.repeat(121) }],
    [
      'image URL over 500',
      { imageUrl: `https://res.cloudinary.com/${'a'.repeat(480)}.jpg` },
    ],
  ])('rejects %s with 422 on create and on edit', async (_name, bad) => {
    const admin = await createAdmin();

    // Kiểm tra từ chối khi tạo mới
    expect(
      (
        await call('post', '/api/v1/gallery', {
          token: admin.token,
          brand: null,
        }).send(photo(bad))
      ).status,
    ).toBe(422);

    // Tạo một ảnh hợp lệ trước, sau đó kiểm tra từ chối khi chỉnh sửa bằng dữ liệu sai
    const { id } = await create(admin.token);
    expect(
      (
        await call('put', `/api/v1/gallery/${id}`, {
          token: admin.token,
          brand: null,
        }).send(photo(bad))
      ).status,
    ).toBe(422);
  });

  // Bối cảnh: admin gửi dữ liệu đúng ở ngưỡng độ dài tối đa cho phép
  // (altText = 200 ký tự, title = 120 ký tự) và trường hợp không có tiêu đề (title = null).
  // Hành động: gọi API POST /api/v1/gallery cho cả hai trường hợp.
  // Kết quả mong đợi: hệ thống đều chấp nhận và tạo thành công với mã 201.
  it('accepts alt and title at their maximum and a null title', async () => {
    const admin = await createAdmin();

    // Trường hợp 1: altText và title đạt đúng độ dài tối đa
    const res = await call('post', '/api/v1/gallery', {
      token: admin.token,
      brand: null,
    }).send(photo({ altText: 'a'.repeat(200), title: 'a'.repeat(120) }));

    expect(res.status).toBe(201);

    // Trường hợp 2: title được truyền là null (không bắt buộc có tiêu đề)
    expect(
      (
        await call('post', '/api/v1/gallery', {
          token: admin.token,
          brand: null,
        }).send(photo({ title: null }))
      ).status,
    ).toBe(201);
  });
});

// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử quy tắc xác thực dữ liệu (validation) của các API sản phẩm.
 * Bao gồm kiểm tra bộ lọc thương hiệu `?brand=` trên API lấy danh sách sản phẩm
 * và kiểm tra các trường dữ liệu khi admin tạo mới/cập nhật sản phẩm.
 * Mọi kiểm tra đều chặn ở lớp middleware trước khi truy vấn database nên không cần kết nối DB.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { bearer, tokenFor } from './helpers';

// Nhóm kiểm thử bộ lọc ?brand= trên GET /products (chỉ nhận 1 chuỗi dài 1–100 ký tự, không rỗng)
describe('GET /products brand filter validation', () => {
  // Đầu vào: query brand quá 100 ký tự, chỉ chứa khoảng trắng, hoặc truyền lặp nhiều lần
  // Hành động: gửi GET /api/v1/products với từng chuỗi query lỗi
  // Kỳ vọng: từ chối với mã 422 và mã lỗi VALIDATION_ERROR trước khi chạy truy vấn DB
  it.each([
    ['too long', `brand=${'a'.repeat(101)}`],
    ['blank', 'brand=%20%20'],
    ['repeated', 'brand=a&brand=b'],
  ])('refuses a %s brand with 422', async (_label, query) => {
    const res = await request(app).get(`/api/v1/products?${query}`);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

// Nhóm kiểm thử dữ liệu tạo mới và cập nhật sản phẩm của admin (chặn trước khi gọi resolveBrand/DB)
describe('admin product validation', () => {
  // Header xác thực quyền admin và payload mẫu hợp lệ để thay đổi từng trường lỗi
  const admin = bearer(tokenFor('admin'));
  const valid = {
    categoryId: 'c',
    name: 'Pate',
    slug: 'pate',
    variants: [{ sku: 'P-1', price: 1 }],
  };

  // Đầu vào: payload sản phẩm hợp lệ nhưng cố tình làm sai 1 trường (slug sai định dạng/quá dài,
  // tên rỗng/quá dài, attributes dạng mảng, mô tả > 20.000 ký tự, brand/nhãn biến thể > 100 ký tự)
  // Hành động: gửi POST /api/v1/products với token admin
  // Kỳ vọng: trả về 422 cùng mã lỗi VALIDATION_ERROR
  it.each([
    ['an accented slug', { ...valid, slug: 'pâté' }],
    ['an upper-case slug', { ...valid, slug: 'Pate' }],
    ['a slug with double dashes', { ...valid, slug: 'pate--meo' }],
    ['a slug over 120 characters', { ...valid, slug: 'a'.repeat(121) }],
    ['a blank name', { ...valid, name: '   ' }],
    ['a name over 200 characters', { ...valid, name: 'a'.repeat(201) }],
    ['attributes as an array', { ...valid, attributes: [] }],
    ['a description over 20 000 characters', { ...valid, description: 'a'.repeat(20_001) }],
    ['a brand over 100 characters', { ...valid, brand: 'a'.repeat(101) }],
    [
      'a variant label over 100 characters',
      { ...valid, variants: [{ sku: 'P-1', price: 1, label: 'a'.repeat(101) }] },
    ],
  ])('refuses %s with 422', async (_label, body) => {
    const res = await request(app)
      .post('/api/v1/products')
      .set(admin)
      .send(body);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  // Đầu vào: body cập nhật chứa slug có dấu tiếng Việt hoặc tên sản phẩm rỗng
  // Hành động: gửi PATCH /api/v1/products/some-id với token admin
  // Kỳ vọng: cả hai trường hợp đều bị từ chối với mã 422
  it('refuses a bad slug or blank name on update too', async () => {
    expect(
      (
        await request(app)
          .patch('/api/v1/products/some-id')
          .set(admin)
          .send({ slug: 'Có Dấu' })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .patch('/api/v1/products/some-id')
          .set(admin)
          .send({ name: '' })
      ).status,
    ).toBe(422);
  });
});

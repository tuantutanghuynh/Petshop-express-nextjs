// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';
import { bearer, tokenFor } from './helpers';

/**
 * Kiểm thử bảo vệ truy cập và validation cho các endpoint quản trị danh mục
 * (theo spec 2026-10-20 admin categories):
 * - Không có token → trả về 401.
 * - Dùng token customer → trả về 403.
 * - Dữ liệu tạo/sửa/sắp xếp sai định dạng → trả về 422.
 *
 * Tất cả đều được xử lý ở tầng middleware trước khi chạy truy vấn, nên không cần database.
 */

// Danh sách các endpoint quản trị danh mục cần kiểm tra xác thực và phân quyền
const ENDPOINTS: [string, string][] = [
  ['get', '/api/v1/categories/admin/list'],
  ['patch', '/api/v1/categories/some-id'],
  ['delete', '/api/v1/categories/some-id'],
  ['put', '/api/v1/categories/reorder'],
];

type Method = 'get' | 'patch' | 'delete' | 'put' | 'post';

// Helper gọi API danh mục có gắn sẵn header thương hiệu X-Brand-Slug: petshop
const call = (m: string, url: string) =>
  request(app)[m as Method](url).set('X-Brand-Slug', 'petshop');

// Nhóm test quyền truy cập vào các endpoint quản trị danh mục
describe('category admin access', () => {
  // Không truyền token → gọi từng endpoint quản trị danh mục → trả về 401
  it.each(ENDPOINTS)('%s %s → 401 without a token', async (m, url) => {
    expect((await call(m, url)).status).toBe(401);
  });

  // Dùng token của khách hàng thường → gọi từng endpoint quản trị danh mục → trả về 403
  it.each(ENDPOINTS)('%s %s → 403 for a customer', async (m, url) => {
    expect(
      (await call(m, url).set(bearer(tokenFor('customer')))).status,
    ).toBe(403);
  });
});

// Nhóm test kiểm tra tính hợp lệ của dữ liệu đầu vào khi admin thao tác danh mục
describe('category admin validation', () => {
  // Helper tạo header Authorization của tài khoản admin
  const admin = () => bearer(tokenFor('admin'));

  // Admin gửi dữ liệu PATCH không hợp lệ (tên trắng/quá 100 ký tự, slug có dấu, mô tả quá 500 ký tự) → trả về 422
  it.each([
    ['blank name', { name: '   ' }],
    ['long name', { name: 'x'.repeat(101) }],
    ['bad slug', { slug: 'Chó Mèo' }],
    ['long description', { description: 'x'.repeat(501) }],
  ])('PATCH refuses a %s with 422', async (_label, body) => {
    const res = await call('patch', '/api/v1/categories/some-id')
      .set(admin())
      .send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  // Admin tạo danh mục mới chỉ gửi name và slug mà thiếu danh mục cha (parentId) → trả về 422
  it('POST needs a name, a slug and a parent', async () => {
    expect(
      (
        await call('post', '/api/v1/categories')
          .set(admin())
          .send({ name: 'A', slug: 'a' })
      ).status,
    ).toBe(422);
  });

  // Admin sắp xếp lại thứ tự danh mục nhưng truyền ids không phải mảng → trả về 422
  it('reorder needs a parent and a list of ids', async () => {
    expect(
      (
        await call('put', '/api/v1/categories/reorder')
          .set(admin())
          .send({ parentId: 'p', ids: 'x' })
      ).status,
    ).toBe(422);
  });
});

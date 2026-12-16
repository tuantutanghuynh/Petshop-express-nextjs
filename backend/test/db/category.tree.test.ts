// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import { createProduct } from './helpers/factories';

/**
 * Bộ test kiểm tra cây danh mục 3 cấp dưới root thương hiệu (theo spec 2026-10-20 category tree):
 *   - Một sản phẩm gắn ở danh mục lá phải hiển thị khi lọc theo chính danh mục lá đó, nhóm cha,
 *     loài thú cưng và root của cửa hàng — nhưng KHÔNG xuất hiện ở nhánh khác (như `meo`).
 *   - Thứ tự danh mục trả về tuân theo `sortOrder`, và hỗ trợ lọc kết hợp theo thương hiệu (`brand`).
 */

// Tạo cây danh mục 3 cấp mẫu: `petshop` → `cho` → `cho-thuc-an` → `hat-cho-cho`, kèm nhánh ngang hàng `meo`
async function threeLevels() {
  const root = await prisma.category.create({ data: { slug: 'petshop', name: 'Shop' } });
  const cho = await prisma.category.create({
    data: { slug: 'cho', name: 'Chó', parentId: root.id, sortOrder: 0 },
  });
  const group = await prisma.category.create({
    data: { slug: 'cho-thuc-an', name: 'Thức ăn', parentId: cho.id },
  });
  const leaf = await prisma.category.create({
    data: { slug: 'hat-cho-cho', name: 'Hạt cho chó', parentId: group.id },
  });
  await prisma.category.create({
    data: { slug: 'meo', name: 'Mèo', parentId: root.id, sortOrder: 1 },
  });
  return { leaf };
}

// Nhóm test lọc sản phẩm theo cây con danh mục, sắp xếp danh mục và lọc theo thương hiệu
describe('category subtree filter', () => {
  // Đầu vào: 1 sản phẩm gắn vào danh mục lá `hat-cho-cho`
  // Hành động: gọi GET /api/v1/products với từng slug tổ tiên (`hat-cho-cho`, `cho-thuc-an`, `cho`, `petshop`) và nhánh khác (`meo`)
  // Kết quả mong đợi: mọi cấp tổ tiên đều trả về 1 sản phẩm; nhánh `meo` trả về 0 sản phẩm
  it('lists a leaf product at every ancestor level', async () => {
    const { leaf } = await threeLevels();
    await createProduct(leaf.id);

    // Sản phẩm phải xuất hiện ở chính nút lá và mọi danh mục cha/ông/root của nó
    for (const slug of ['hat-cho-cho', 'cho-thuc-an', 'cho', 'petshop']) {
      const res = await call('get', `/api/v1/products?categorySlug=${slug}`, { brand: null });
      expect(res.status, slug).toBe(200);
      expect(res.body.meta.total, slug).toBe(1);
    }

    // Không được lẫn sang nhánh khác (`meo`)
    const other = await call('get', '/api/v1/products?categorySlug=meo', { brand: null });
    expect(other.body.meta.total).toBe(0);
  });

  // Đầu vào: `cho` ban đầu có `sortOrder = 0` và `meo` có `sortOrder = 1`, sau đó cập nhật `cho` thành `sortOrder = 5`
  // Hành động: gọi GET /api/v1/categories
  // Kết quả mong đợi: thứ tự trả về đổi thành `['meo', 'cho']` theo `sortOrder` tăng dần
  it('returns categories ordered by sortOrder', async () => {
    await threeLevels();
    await prisma.category.update({ where: { slug: 'cho' }, data: { sortOrder: 5 } });

    const res = await call('get', '/api/v1/categories', { brand: null });
    const species = res.body.data
      .filter((c: { slug: string }) => ['cho', 'meo'].includes(c.slug))
      .map((c: { slug: string }) => c.slug);
    expect(species).toEqual(['meo', 'cho']);
  });

  // Đầu vào: 2 sản phẩm dưới `hat-cho-cho` thuộc 2 thương hiệu 'Royal Canin' và 'Other'
  // Hành động: gọi GET /api/v1/products?categorySlug=cho&brand=royal%20canin (viết thường toàn bộ)
  // Kết quả mong đợi: lọc theo thương hiệu không phân biệt hoa thường, trả về đúng 1 sản phẩm 'Royal Canin'
  it('filters by brand, ignoring case, within a category', async () => {
    const { leaf } = await threeLevels();
    await createProduct(leaf.id, { brand: 'Royal Canin' });
    await createProduct(leaf.id, { brand: 'Other' });

    const res = await call(
      'get',
      '/api/v1/products?categorySlug=cho&brand=royal%20canin',
      { brand: null },
    );
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0].brand).toBe('Royal Canin');
  });
});

// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
// Kiểm thử script khởi tạo dữ liệu mẫu cho cửa hàng thú cưng (`seedPetshopCatalog`):
// - Tạo đúng cây danh mục gốc `petshop` phân theo loài (`cho`, `meo`) và danh sách sản phẩm đang bán.
// - Gắn sản phẩm demo vào các danh mục lá, giữ bảng thông số thức ăn và dọn danh mục phẳng cũ.
// - Bao phủ đủ các trạng thái hiển thị trên storefront (nhiều biến thể, có giảm giá, hết hàng).
// - Đảm bảo tính idempotent (chạy lại nhiều lần không nhân bản dữ liệu hay đặt lại tồn kho)
//   và bất biến sổ cái kho: tổng `delta` trong `InventoryMovement` của mỗi biến thể = `stockQuantity`.

import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { pool } from './helpers/db';
import { call } from './helpers/http';
import { seedPetshopCatalog } from '../../scripts/petshopCatalog';

// Nhóm kiểm thử toàn bộ hành vi khởi tạo, di chuyển dữ liệu cũ và tính toàn vẹn của `seedPetshopCatalog`.
describe('seedPetshopCatalog', () => {
  // Bối cảnh: Cơ sở dữ liệu trống.
  // Hành động: Chạy `seedPetshopCatalog(prisma)`, sau đó gọi API công khai lấy sản phẩm và danh mục.
  // Kỳ vọng: API trả về ít nhất 10 sản phẩm thuộc thương hiệu `petshop`; danh mục gốc `petshop`
  // có 2 danh mục con cấp 1 là loài thú cưng (`cho`, `meo`) theo spec 2026-10-20.
  it('creates the petshop root with its categories and active products', async () => {
    await seedPetshopCatalog(prisma);

    const res = await call('get', '/api/v1/products?categorySlug=petshop&pageSize=50');
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBeGreaterThanOrEqual(10);

    const cats = await call('get', '/api/v1/categories');
    const root = cats.body.data.find(
      (c: { slug: string; parentId: string | null }) =>
        c.slug === 'petshop' && c.parentId === null,
    );
    expect(root).toBeDefined();

    // Theo spec 2026-10-20: tầng trên cùng dưới gốc cửa hàng là loài vật, mọi nhóm hàng khác nằm bên dưới
    const species = cats.body.data
      .filter((c: { parentId: string | null }) => c.parentId === root.id)
      .map((c: { slug: string }) => c.slug);
    expect(species).toEqual(['cho', 'meo']);
  });

  // Bối cảnh: Chạy seed trên cơ sở dữ liệu trống.
  // Hành động: Truy vấn sản phẩm `hat-cho-cho-truong-thanh-vi-ga` kèm danh mục và thuộc tính danh mục.
  // Kỳ vọng: Sản phẩm nằm ở danh mục lá `hat-cho-cho`, có đủ 3 thuộc tính thông số thức ăn
  // (`do_tuoi`, `khoi_luong`, `xuat_xu`) và không còn tồn tại các danh mục phẳng kiểu cũ.
  it('files demo products on tree leaves and keeps the food spec table', async () => {
    await seedPetshopCatalog(prisma);

    const hat = await prisma.product.findUniqueOrThrow({
      where: { slug: 'hat-cho-cho-truong-thanh-vi-ga' },
      include: { category: { include: { attributes: true } } },
    });

    expect(hat.category.slug).toBe('hat-cho-cho');
    expect(hat.category.attributes.map((a) => a.attributeKey).sort()).toEqual([
      'do_tuoi',
      'khoi_luong',
      'xuat_xu',
    ]);
    expect(
      await prisma.category.count({
        where: { slug: { in: ['thuc-an-hat', 'pate', 'phu-kien', 'suc-khoe'] } },
      }),
    ).toBe(0);
  });

  // Bối cảnh: DB đang chứa cấu trúc danh mục phẳng cũ (`pate`, `phu-kien`), trong đó:
  // - `pate` chỉ chứa sản phẩm demo thuộc quyền seed (`pate-cho-vi-bo`).
  // - `phu-kien` chứa sản phẩm riêng của chủ cửa hàng (`owner-product`).
  // Hành động: Chạy `seedPetshopCatalog(prisma)`.
  // Kỳ vọng: Sản phẩm demo được chuyển sang danh mục lá mới (`pate-cho-cho`), danh mục cũ `pate`
  // bị xoá vì đã rỗng, còn danh mục `phu-kien` vẫn được giữ nguyên để không làm hỏng dữ liệu chủ shop.
  it('moves demo products off the old flat categories of an earlier seed, then removes them', async () => {
    // Chuẩn bị dữ liệu mô phỏng trạng thái sau một bản seed cũ
    const root = await prisma.category.create({
      data: { slug: 'petshop', name: 'Siêu thị của chó mèo' },
    });
    const pate = await prisma.category.create({
      data: { slug: 'pate', name: 'Pate', parentId: root.id },
    });
    const keep = await prisma.category.create({
      data: { slug: 'phu-kien', name: 'Phụ kiện', parentId: root.id },
    });
    await prisma.product.create({
      data: {
        slug: 'pate-cho-vi-bo',
        name: 'Pate cho chó vị bò',
        categoryId: pate.id,
        attributes: {},
      },
    });
    await prisma.product.create({
      data: {
        slug: 'owner-product',
        name: 'Owner product',
        categoryId: keep.id,
        attributes: {},
      },
    });

    // Chạy seed phiên bản mới để nâng cấp cây danh mục
    await seedPetshopCatalog(prisma);

    // Kiểm tra sản phẩm demo đã được chuyển chỗ và danh mục cũ rỗng đã bị dọn
    const moved = await prisma.product.findUniqueOrThrow({
      where: { slug: 'pate-cho-vi-bo' },
      include: { category: true },
    });
    expect(moved.category.slug).toBe('pate-cho-cho');
    expect(await prisma.category.findUnique({ where: { slug: 'pate' } })).toBeNull();
    // Danh mục nào vẫn còn chứa sản phẩm không phải của seed thì phải được giữ nguyên
    expect(await prisma.category.findUnique({ where: { slug: 'phu-kien' } })).not.toBeNull();
  });

  // Bối cảnh: Chạy seed để tạo bộ dữ liệu demo cho giao diện storefront.
  // Hành động: Đọc toàn bộ biến thể sản phẩm vừa được tạo.
  // Kỳ vọng: Có ít nhất 1 sản phẩm có nhiều biến thể, có biến thể đang giảm giá (`compareAtPrice > price`)
  // và có biến thể ở trạng thái hết hàng (`stockQuantity === 0`).
  it('covers the storefront states: several variants, a real discount, out of stock', async () => {
    await seedPetshopCatalog(prisma);

    const variants = await prisma.productVariant.findMany({
      select: { productId: true, price: true, compareAtPrice: true, stockQuantity: true },
    });

    // Đếm số lượng biến thể theo từng sản phẩm
    const perProduct = new Map<string, number>();
    for (const v of variants)
      perProduct.set(v.productId, (perProduct.get(v.productId) ?? 0) + 1);

    expect([...perProduct.values()].some((n) => n > 1)).toBe(true);
    expect(variants.some((v) => v.compareAtPrice !== null && v.compareAtPrice > v.price)).toBe(
      true,
    );
    expect(variants.some((v) => v.stockQuantity === 0)).toBe(true);
  });

  // Bối cảnh: Đã chạy `seedPetshopCatalog` lần đầu tiên.
  // Hành động: Chụp số đếm các bảng và tổng tồn kho, chạy seed lần 2, rồi chụp lại để so sánh.
  // Kỳ vọng: Mọi số đếm (Product, ProductVariant, Category, InventoryMovement) và tổng tồn kho đều không đổi.
  it('can run twice without duplicating rows or touching stock', async () => {
    await seedPetshopCatalog(prisma);
    const before = await pool.query(`SELECT (SELECT count(*) FROM "Product") p, (SELECT count(*) FROM "ProductVariant") v,
      (SELECT count(*) FROM "Category") c, (SELECT count(*) FROM "InventoryMovement") m, (SELECT sum("stockQuantity") FROM "ProductVariant") s`);

    await seedPetshopCatalog(prisma);
    const after = await pool.query(`SELECT (SELECT count(*) FROM "Product") p, (SELECT count(*) FROM "ProductVariant") v,
      (SELECT count(*) FROM "Category") c, (SELECT count(*) FROM "InventoryMovement") m, (SELECT sum("stockQuantity") FROM "ProductVariant") s`);

    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  // Bối cảnh: Chạy seed khởi tạo tồn kho đầu kỳ cho tất cả biến thể.
  // Hành động: Truy vấn các biến thể có `stockQuantity` khác với tổng `delta` trong `InventoryMovement`.
  // Kỳ vọng: Không có biến thể nào lệch sổ cái (kết quả truy vấn là mảng rỗng `[]`).
  it('records opening stock in the ledger for every variant', async () => {
    await seedPetshopCatalog(prisma);

    const { rows } = await pool.query(`
      SELECT v."sku", v."stockQuantity", COALESCE(sum(m."delta"), 0)::int AS ledger
      FROM "ProductVariant" v LEFT JOIN "InventoryMovement" m ON m."variantId" = v."id"
      GROUP BY v."id" HAVING v."stockQuantity" <> COALESCE(sum(m."delta"), 0)`);

    expect(rows).toEqual([]);
  });
});

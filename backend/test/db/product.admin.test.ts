// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import { createAdmin, createProduct, createUser } from './helpers/factories';
import {
  assertProductSlugFree,
  changeProductSlug,
  getShopProduct,
  imageInShop,
  productInShop,
  resolveProductSlug,
  variantInShop,
} from '../../services/productAdmin.service';
import { categorySubtreeIds } from '../../utils/categoryTree';

// ============================================================================
// Kiểm thử quản trị sản phẩm (spec 2026-11-04):
//   1. Cô lập dữ liệu theo phạm vi cửa hàng (shop scope): cửa hàng "petshop"
//      (cây danh mục root → cho → hat-cho-cho) không được xem/sửa/xóa sản phẩm,
//      biến thể hay hình ảnh thuộc cửa hàng khác ("gomsu").
//   2. Lịch sử chuyển hướng slug (`slugRedirects`): giữ slug cũ khi đổi tên,
//      chặn sản phẩm khác chiếm dụng, giải phóng khi đổi lại, và ẩn nếu là bản nháp.
//   3. Toàn bộ API quản trị sản phẩm: phân quyền, danh sách, tạo/sửa sản phẩm.
// ============================================================================

/**
 * Helper dựng môi trường gồm 2 cửa hàng tách biệt:
 * - Shop của mình: `petshop` → `cho` → `hat-cho-cho`, có 1 sản phẩm nháp (`hat-a`).
 * - Shop khác: `gomsu`, có 1 sản phẩm (`binh-gom`) kèm biến thể và 1 ảnh sản phẩm.
 */
async function shop() {
  // Tạo cây danh mục cho shop hiện tại và danh mục gốc của shop khác
  const root = await prisma.category.create({
    data: { slug: 'petshop', name: 'Shop' },
  });
  const cho = await prisma.category.create({
    data: { slug: 'cho', name: 'Chó', parentId: root.id },
  });
  const leaf = await prisma.category.create({
    data: { slug: 'hat-cho-cho', name: 'Hạt cho chó', parentId: cho.id },
  });
  const gomsu = await prisma.category.create({
    data: { slug: 'gomsu', name: 'Gốm' },
  });

  // Tính tập ID danh mục thuộc phạm vi cửa hàng `petshop`
  const all = await prisma.category.findMany({
    select: { id: true, parentId: true },
  });
  const scope = { shopIds: categorySubtreeIds(all, root.id) };

  // Tạo sản phẩm nháp thuộc shop mình và sản phẩm + ảnh thuộc shop khác
  const ours = await createProduct(leaf.id, { slug: 'hat-a', status: 'draft' });
  const foreign = await createProduct(gomsu.id, { slug: 'binh-gom' });
  const img = await prisma.productImage.create({
    data: {
      productId: foreign.id,
      url: 'https://res.cloudinary.com/x/a.jpg',
    },
  });

  return { scope, leaf, gomsu, ours, foreign, img };
}

// Nhóm kịch bản kiểm thử tầng service về phạm vi cửa hàng (shop scope)
describe('shop scope', () => {
  // Bối cảnh: có sản phẩm nháp của shop mình và sản phẩm/biến thể/ảnh của shop khác.
  // Hành động: gọi các hàm service kiểm tra phạm vi cửa hàng.
  // Kết quả: lấy được sản phẩm nháp của shop mình; mọi tài nguyên của shop khác đều
  // bị từ chối bằng lỗi 404 với mã cụ thể (PRODUCT / VARIANT / IMAGE_NOT_FOUND).
  it('finds a draft product of the shop and hides everything of another storefront', async () => {
    const t = await shop();

    // Đọc thành công sản phẩm nháp thuộc shop mình
    expect((await getShopProduct(t.scope, t.ours.id)).status).toBe('draft');

    // Mọi tài nguyên của shop khác đều không được phép truy cập (trả 404)
    await expect(productInShop(t.scope, t.foreign.id)).rejects.toMatchObject({
      status: 404,
      code: 'PRODUCT_NOT_FOUND',
    });
    await expect(
      variantInShop(t.scope, t.foreign.variants[0].id),
    ).rejects.toMatchObject({
      status: 404,
      code: 'VARIANT_NOT_FOUND',
    });
    await expect(imageInShop(t.scope, t.img.id)).rejects.toMatchObject({
      status: 404,
      code: 'IMAGE_NOT_FOUND',
    });
  });
});

// Nhóm kịch bản kiểm thử tầng service cho lịch sử slug và cơ chế chuyển hướng (slug redirect)
describe('slug history', () => {
  // Bối cảnh: sản phẩm `hat-a` đổi slug sang `hat-b` và bật bán (`active`).
  // Hành động: kiểm tra resolve slug cũ, kiểm tra tính khả dụng của slug cũ cho sản phẩm
  // khác vs chính chủ, rồi đổi slug quay lại `hat-a`.
  // Kết quả: `hat-a` trỏ sang `hat-b` và bị khóa với sản phẩm khác (`409 SLUG_TAKEN`),
  // nhưng chính sản phẩm đó vẫn đổi lại được; sau khi đổi lại, `hat-a` hết redirect còn
  // `hat-b` chuyển hướng về `hat-a`.
  it('keeps the old slug, frees it again when the product returns to it, and blocks it for others', async () => {
    const t = await shop();

    // Đổi slug `hat-a` → `hat-b` và kích hoạt bán trong cùng 1 transaction
    await prisma.$transaction(async (tx) => {
      await changeProductSlug(tx, t.ours, 'hat-b');
      await tx.product.update({
        where: { id: t.ours.id },
        data: { slug: 'hat-b', status: 'active' },
      });
    });

    // Slug cũ chuyển hướng sang slug mới
    expect(await resolveProductSlug('hat-a')).toBe('hat-b');

    // Sản phẩm khác không được dùng lại slug cũ đang nằm trong lịch sử redirect
    await expect(assertProductSlugFree('hat-a')).rejects.toMatchObject({
      status: 409,
      code: 'SLUG_TAKEN',
    });

    // Chính sản phẩm đó vẫn được phép đổi quay lại slug cũ của mình
    await expect(
      assertProductSlugFree('hat-a', t.ours.id),
    ).resolves.toBeUndefined();

    // Đổi ngược slug từ `hat-b` về lại `hat-a`
    await prisma.$transaction(async (tx) => {
      await changeProductSlug(tx, { id: t.ours.id, slug: 'hat-b' }, 'hat-a');
      await tx.product.update({
        where: { id: t.ours.id },
        data: { slug: 'hat-a' },
      });
    });

    // Bản ghi redirect cho `hat-a` bị xóa (404), thay vào đó `hat-b` trỏ về `hat-a`
    await expect(resolveProductSlug('hat-a')).rejects.toMatchObject({
      status: 404,
    });
    expect(await resolveProductSlug('hat-b')).toBe('hat-a');
  });

  // Bối cảnh: sản phẩm vẫn ở trạng thái `draft` (chưa mở bán) và đổi slug `hat-a` → `hat-b`.
  // Hành động: gọi `resolveProductSlug('hat-a')`.
  // Kết quả: trả 404 để không lộ đường dẫn của sản phẩm chưa công khai.
  it('does not resolve to a product that is not on sale', async () => {
    const t = await shop();

    await prisma.$transaction(async (tx) => {
      await changeProductSlug(tx, t.ours, 'hat-b');
      await tx.product.update({
        where: { id: t.ours.id },
        data: { slug: 'hat-b' }, // vẫn giữ nguyên trạng thái draft
      });
    });

    await expect(resolveProductSlug('hat-a')).rejects.toMatchObject({
      status: 404,
    });
  });
});

/**
 * Helper tạo tài khoản admin và trả về hàm gọi nhanh các endpoint dưới `/api/v1/products`.
 */
const asAdmin = async () => {
  const admin = await createAdmin();
  return (m: 'get' | 'post' | 'patch' | 'delete', url: string) =>
    call(m, `/api/v1/products${url}`, { token: admin.token });
};

// Nhóm kịch bản kiểm thử các endpoint HTTP quản trị sản phẩm
describe('admin product API', () => {
  // Bối cảnh: có sản phẩm nháp của shop mình và toàn bộ tài nguyên (sản phẩm, biến thể, ảnh)
  // của shop khác.
  // Hành động: kiểm tra quyền truy cập của admin, khách vãng lai (không token), khách hàng thường,
  // và thử gọi mọi endpoint xem/sửa/xóa/nhập kho/quản lý ảnh lên tài nguyên shop khác.
  // Kết quả: admin đọc được bản nháp của shop mình; chưa đăng nhập → 401; khách thường → 403;
  // mọi thao tác sang shop khác đều bị ẩn hoàn toàn với mã 404.
  it('reads a draft by id and refuses visitors, customers and other storefronts', async () => {
    const t = await shop();
    const as = await asAdmin();

    // Admin xem được sản phẩm nháp của shop mình
    expect((await as('get', `/admin/${t.ours.id}`)).body.data).toMatchObject({
      id: t.ours.id,
      status: 'draft',
    });

    // Khách vãng lai (401) và tài khoản khách hàng thường (403) bị chặn
    expect(
      (await call('get', `/api/v1/products/admin/${t.ours.id}`)).status,
    ).toBe(401);
    expect(
      (
        await call('get', `/api/v1/products/admin/${t.ours.id}`, {
          token: (await createUser()).token,
        })
      ).status,
    ).toBe(403);

    // Mọi thao tác CRUD trên sản phẩm của shop khác đều trả 404
    expect((await as('get', `/admin/${t.foreign.id}`)).status).toBe(404);
    expect(
      (await as('patch', `/${t.foreign.id}`).send({ name: 'X' })).status,
    ).toBe(404);
    expect((await as('delete', `/${t.foreign.id}`)).status).toBe(404);

    // Mọi thao tác trên biến thể và sổ kho của shop khác đều trả 404
    expect(
      (
        await as('patch', `/variants/${t.foreign.variants[0].id}`).send({
          price: 1,
        })
      ).status,
    ).toBe(404);
    expect(
      (await as('delete', `/variants/${t.foreign.variants[0].id}`)).status,
    ).toBe(404);
    expect(
      (
        await as('post', `/${t.foreign.id}/variants`).send({
          sku: 'G-2',
          price: 1,
        })
      ).status,
    ).toBe(404);
    expect(
      (await as('get', `/variants/${t.foreign.variants[0].id}/stock-movements`))
        .status,
    ).toBe(404);
    expect(
      (
        await as(
          'post',
          `/variants/${t.foreign.variants[0].id}/stock-movements`,
        ).send({ type: 'STOCKTAKE', countedQuantity: 1 })
      ).status,
    ).toBe(404);

    // Mọi thao tác trên hình ảnh sản phẩm của shop khác đều trả 404
    expect(
      (
        await as('post', `/${t.foreign.id}/images`).send({
          url: 'https://res.cloudinary.com/x/b.jpg',
        })
      ).status,
    ).toBe(404);
    expect(
      (await as('patch', `/images/${t.img.id}`).send({ position: 2 })).status,
    ).toBe(404);
    expect((await as('delete', `/images/${t.img.id}`)).status).toBe(404);
  });

  // Bối cảnh: DB có cả sản phẩm của `petshop` và `gomsu`.
  // Hành động: gọi `GET /admin/list` không lọc và lọc theo `categorySlug=gomsu`.
  // Kết quả: chỉ trả về sản phẩm của `petshop`; lọc theo danh mục shop khác trả về mảng rỗng.
  it('lists only the shop products', async () => {
    const t = await shop();
    const as = await asAdmin();

    const ids = (await as('get', '/admin/list')).body.data.map(
      (p: { id: string }) => p.id,
    );
    expect(ids).toEqual([t.ours.id]);
    expect((await as('get', '/admin/list?categorySlug=gomsu')).body.data).toEqual(
      [],
    );
  });

  // Bối cảnh: admin của `petshop` cố gắng gắn sản phẩm vào danh mục `gomsu`.
  // Hành động: gửi POST tạo mới và PATCH cập nhật với `categoryId` thuộc shop khác.
  // Kết quả: cả hai đều bị từ chối với mã lỗi `CATEGORY_NOT_FOUND`.
  it('refuses a category of another storefront on create and update', async () => {
    const t = await shop();
    const as = await asAdmin();

    const body = {
      categoryId: t.gomsu.id,
      name: 'X',
      slug: 'x',
      variants: [{ sku: 'X-1', price: 1 }],
    };
    expect((await as('post', '').send(body)).body.error.code).toBe(
      'CATEGORY_NOT_FOUND',
    );
    expect(
      (await as('patch', `/${t.ours.id}`).send({ categoryId: t.gomsu.id })).body
        .error.code,
    ).toBe('CATEGORY_NOT_FOUND');
  });

  // Bối cảnh: admin tạo sản phẩm mới có tên chứa khoảng trắng thừa và biến thể kèm `label`.
  // Hành động: gọi `POST /api/v1/products`.
  // Kết quả: trả về 201, tên sản phẩm được trim gọn gàng và `label` được lưu vào `variantAttributes`.
  it('stores the variant label sent on create', async () => {
    const t = await shop();
    const as = await asAdmin();

    const res = await as('post', '').send({
      categoryId: t.leaf.id,
      name: ' Hạt mới ',
      slug: 'hat-moi',
      variants: [{ sku: 'HM-1', label: 'Gói 1kg', price: 1000 }],
    });

    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Hạt mới');
    expect(res.body.data.variants[0].variantAttributes).toEqual({
      label: 'Gói 1kg',
    });
  });

  // Bối cảnh: sản phẩm `hat-a` được đổi slug sang `hat-moi` và chuyển sang `active`.
  // Hành động: gọi endpoint công khai `/resolve/hat-a`, thử tạo sản phẩm khác dùng lại `hat-a`,
  // rồi đổi lại slug sản phẩm ban đầu về `hat-a`.
  // Kết quả: `/resolve/hat-a` chuyển hướng sang `hat-moi`; sản phẩm khác tạo với `hat-a` bị báo
  // `SLUG_TAKEN`; sau khi đổi ngược về `hat-a`, đường dẫn redirect cũ không còn tồn tại (404).
  it('renames a product on sale and redirects the old slug', async () => {
    const t = await shop();
    const as = await asAdmin();

    // Đổi slug sang `hat-moi` và bật bán
    expect(
      (
        await as('patch', `/${t.ours.id}`).send({
          slug: 'hat-moi',
          status: 'active',
        })
      ).status,
    ).toBe(200);

    // Endpoint công khai chuyển hướng slug cũ sang slug mới
    expect(
      (await call('get', '/api/v1/products/resolve/hat-a', { brand: null })).body
        .data,
    ).toEqual({ slug: 'hat-moi' });

    // Không cho sản phẩm khác chiếm lại slug cũ đang có lịch sử chuyển hướng
    const other = {
      categoryId: t.leaf.id,
      name: 'Y',
      slug: 'hat-a',
      variants: [{ sku: 'Y-1', price: 1 }],
    };
    expect((await as('post', '').send(other)).body.error.code).toBe('SLUG_TAKEN');

    // Đổi sản phẩm ban đầu về lại slug `hat-a` → xóa bản ghi redirect `hat-a`
    expect(
      (await as('patch', `/${t.ours.id}`).send({ slug: 'hat-a' })).status,
    ).toBe(200);
    expect(
      (await call('get', '/api/v1/products/resolve/hat-a', { brand: null }))
        .status,
    ).toBe(404);
  });
});

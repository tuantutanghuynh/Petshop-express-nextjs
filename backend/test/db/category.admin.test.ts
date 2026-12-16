// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import { createAdmin, createProduct } from './helpers/factories';

/**
 * Bộ test kiểm tra các API quản trị danh mục (`/api/v1/categories`) dành cho admin:
 * liệt kê, tạo mới, cập nhật/di chuyển nhánh, redirect slug cũ, xóa và sắp xếp lại thứ tự.
 *
 * Mục tiêu đảm bảo cây danh mục luôn đúng giới hạn 3 cấp dưới root, không có vòng lặp cha-con,
 * và admin của cửa hàng `petshop` không thể đụng tới danh mục của cửa hàng khác (`gomsu`).
 */

// Khởi tạo cây danh mục mẫu (theo spec 2026-10-20 admin categories):
//   root (`petshop`) → `cho` (sortOrder 0) → `cho-thuc-an` (group) → `hat-cho-cho` (leaf)
//   root (`petshop`) → `meo` (sortOrder 1)
//   và một cửa hàng độc lập khác là `gomsu` (phải luôn nằm ngoài tầm truy cập của admin petshop).
async function tree() {
  const root = await prisma.category.create({ data: { slug: 'petshop', name: 'Shop' } });
  const cho = await prisma.category.create({
    data: { slug: 'cho', name: 'Chó', parentId: root.id, sortOrder: 0 },
  });
  const meo = await prisma.category.create({
    data: { slug: 'meo', name: 'Mèo', parentId: root.id, sortOrder: 1 },
  });
  const group = await prisma.category.create({
    data: { slug: 'cho-thuc-an', name: 'Thức ăn', parentId: cho.id },
  });
  const leaf = await prisma.category.create({
    data: { slug: 'hat-cho-cho', name: 'Hạt cho chó', parentId: group.id },
  });
  const gomsu = await prisma.category.create({ data: { slug: 'gomsu', name: 'Gốm' } });

  const admin = await createAdmin();
  const as = (m: 'get' | 'post' | 'patch' | 'delete' | 'put', url: string) =>
    call(m, `/api/v1/categories${url}`, { token: admin.token });

  return { root, cho, meo, group, leaf, gomsu, as };
}

// Nhóm test API lấy danh sách danh mục cho trang quản trị
describe('admin list', () => {
  // Đầu vào: cây danh mục `petshop` có 1 sản phẩm ở nút lá `hat-cho-cho`, và cửa hàng khác `gomsu`
  // Hành động: admin gọi GET /api/v1/categories/admin/list
  // Kết quả mong đợi: chỉ trả về các danh mục thuộc `petshop` (không chứa `gomsu`) kèm số đếm sản phẩm và danh mục con
  it('lists only the shop tree with counts', async () => {
    const t = await tree();
    await createProduct(t.leaf.id);

    const res = await t.as('get', '/admin/list');
    expect(res.status).toBe(200);

    const slugs = res.body.data.map((c: { slug: string }) => c.slug);
    expect(slugs).toContain('hat-cho-cho');
    expect(slugs).not.toContain('gomsu');

    const leaf = res.body.data.find((c: { slug: string }) => c.slug === 'hat-cho-cho');
    expect(leaf._count).toMatchObject({ products: 1, children: 0 });
  });
});

// Nhóm test API tạo danh mục mới
describe('create', () => {
  // Đầu vào: cây danh mục 3 cấp hiện có và cửa hàng khác `gomsu`
  // Hành động: tạo danh mục hợp lệ dưới `group`, sau đó thử tạo cấp thứ 4, tạo trùng slug, và tạo dưới `gomsu`
  // Kết quả mong đợi: danh mục hợp lệ được chèn vào cuối (`sortOrder = 1`); các trường hợp sai bị chặn với mã lỗi tương ứng
  it('adds at the end of the parent and refuses a fourth level or a used slug', async () => {
    const t = await tree();

    // Tạo danh mục hợp lệ ở cấp 3 (dưới `group`, vốn đã có sẵn 1 con là `leaf` ở sortOrder 0)
    const res = await t.as('post', '').send({
      name: 'Pate',
      slug: 'pate-cho-cho',
      parentId: t.group.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.sortOrder).toBe(1);

    // Từ chối tạo con dưới nút lá (sẽ thành cấp thứ 4, vượt giới hạn độ sâu)
    expect(
      (
        await t.as('post', '').send({
          name: 'Quá sâu',
          slug: 'qua-sau',
          parentId: t.leaf.id,
        })
      ).body.error.code,
    ).toBe('CATEGORY_TOO_DEEP');

    // Từ chối slug đã tồn tại
    expect(
      (
        await t.as('post', '').send({
          name: 'Trùng',
          slug: 'cho',
          parentId: t.root.id,
        })
      ).body.error.code,
    ).toBe('SLUG_TAKEN');

    // Từ chối tạo dưới cửa hàng khác (`gomsu`) bằng lỗi 404 để không lộ sự tồn tại
    expect(
      (
        await t.as('post', '').send({
          name: 'Ngoài',
          slug: 'ngoai',
          parentId: t.gomsu.id,
        })
      ).status,
    ).toBe(404);
  });
});

// Nhóm test API cập nhật thông tin, di chuyển nhánh và đổi slug danh mục
describe('update', () => {
  // Đầu vào: danh mục lá `hat-cho-cho`
  // Hành động: PATCH tên có khoảng trắng 2 đầu và mô tả là chuỗi rỗng
  // Kết quả mong đợi: tên được trim gọn thành 'Hạt khô' và mô tả rỗng được chuẩn hóa thành `null`
  it('edits name and description', async () => {
    const t = await tree();
    const res = await t.as('patch', `/${t.leaf.id}`).send({
      name: ' Hạt khô ',
      description: '',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Hạt khô', description: null });
  });

  // Đầu vào: cây danh mục mẫu với nhánh `cho -> group -> leaf` và `meo`
  // Hành động: di chuyển `group` sang dưới `meo`, rồi thử tạo vòng lặp (`meo` dưới `group`) và thử vượt độ sâu 3 (`meo` dưới `cho`)
  // Kết quả mong đợi: di chuyển hợp lệ thành công; tạo vòng lặp báo `CATEGORY_CYCLE`; vượt cấp 3 báo `CATEGORY_TOO_DEEP`
  it('moves to another parent at the end, refusing cycles and depth over 3', async () => {
    const t = await tree();

    // Di chuyển nhánh `group -> leaf` sang làm con của `meo`
    const moved = await t.as('patch', `/${t.group.id}`).send({ parentId: t.meo.id });
    expect(moved.status).toBe(200);
    expect(moved.body.data.parentId).toBe(t.meo.id);

    // Không được đưa cha (`meo`) xuống làm con của con nó (`group`) vì sẽ tạo vòng lặp
    expect(
      (await t.as('patch', `/${t.meo.id}`).send({ parentId: t.group.id })).body.error.code,
    ).toBe('CATEGORY_CYCLE');

    // `meo` hiện đang chứa `group → leaf` (chiều cao 2); nếu đặt dưới `cho` (độ sâu 1) sẽ chạm tới cấp thứ 4
    expect(
      (await t.as('patch', `/${t.meo.id}`).send({ parentId: t.cho.id })).body.error.code,
    ).toBe('CATEGORY_TOO_DEEP');
  });

  // Đầu vào: danh mục `hat-cho-cho`
  // Hành động: đổi slug sang `hat-kho-cho-cho`, kiểm tra resolve & chặn tái sử dụng slug cũ, rồi đổi ngược lại `hat-cho-cho`
  // Kết quả mong đợi: slug cũ tự động chuyển hướng sang slug mới và được bảo vệ khỏi bị chiếm; khi đổi về lại thì redirect cũ bị xóa và tạo redirect ngược lại
  it('keeps the old slug as a redirect, and renaming back removes it', async () => {
    const t = await tree();

    // Đổi slug sang tên mới -> slug cũ phải resolve về slug mới
    expect(
      (await t.as('patch', `/${t.leaf.id}`).send({ slug: 'hat-kho-cho-cho' })).status,
    ).toBe(200);
    expect(
      (await call('get', '/api/v1/categories/resolve/hat-cho-cho', { brand: null })).body.data,
    ).toEqual({ slug: 'hat-kho-cho-cho' });

    // Danh mục khác không được phép lấy slug đang được giữ làm redirect
    expect(
      (
        await t.as('post', '').send({
          name: 'X',
          slug: 'hat-cho-cho',
          parentId: t.group.id,
        })
      ).body.error.code,
    ).toBe('SLUG_TAKEN');

    // Đổi ngược về slug cũ -> bản ghi redirect cho `hat-cho-cho` bị xóa (resolve trả 404), còn `hat-kho-cho-cho` redirect về `hat-cho-cho`
    expect((await t.as('patch', `/${t.leaf.id}`).send({ slug: 'hat-cho-cho' })).status).toBe(
      200,
    );
    expect(
      (await call('get', '/api/v1/categories/resolve/hat-cho-cho', { brand: null })).status,
    ).toBe(404);
    expect(
      (await call('get', '/api/v1/categories/resolve/hat-kho-cho-cho', { brand: null })).body
        .data,
    ).toEqual({ slug: 'hat-cho-cho' });
  });

  // Đầu vào: danh mục gốc của cửa hàng (`root`) và danh mục của cửa hàng khác (`gomsu`)
  // Hành động: admin gọi PATCH đổi tên từng danh mục đó
  // Kết quả mong đợi: cả hai đều bị từ chối với mã 404
  it('cannot touch the root or another storefront', async () => {
    const t = await tree();
    expect((await t.as('patch', `/${t.root.id}`).send({ name: 'X' })).status).toBe(404);
    expect((await t.as('patch', `/${t.gomsu.id}`).send({ name: 'X' })).status).toBe(404);
  });
});

// Nhóm test API xóa danh mục
describe('delete', () => {
  // Đầu vào: `group` còn danh mục con, `leaf` được gắn 1 sản phẩm, và `meo` hoàn toàn trống
  // Hành động: lần lượt gọi DELETE lên `group`, `leaf` và `meo`
  // Kết quả mong đợi: chặn xóa danh mục còn con hoặc còn sản phẩm (409 `CATEGORY_NOT_EMPTY` kèm chi tiết số lượng), chỉ cho xóa danh mục rỗng
  it('refuses a category that still holds children or products, deletes an empty one', async () => {
    const t = await tree();

    // Không cho xóa danh mục đang có danh mục con
    const busy = await t.as('delete', `/${t.group.id}`);
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('CATEGORY_NOT_EMPTY');
    expect(busy.body.error.details).toMatchObject({ children: 1 });

    // Không cho xóa danh mục đang chứa sản phẩm
    await createProduct(t.leaf.id);
    expect((await t.as('delete', `/${t.leaf.id}`)).body.error.details).toMatchObject({
      products: 1,
    });

    // Danh mục rỗng (`meo`) được xóa thành công khỏi DB
    expect((await t.as('delete', `/${t.meo.id}`)).status).toBe(200);
    expect(await prisma.category.findUnique({ where: { id: t.meo.id } })).toBeNull();
  });
});

// Nhóm test API sắp xếp lại thứ tự các danh mục cùng cấp
describe('reorder', () => {
  // Đầu vào: dưới `root` có 2 danh mục con theo thứ tự [`cho`, `meo`]
  // Hành động: gửi PUT /reorder đảo thành [`meo`, `cho`], sau đó gửi danh sách thiếu phần tử chỉ gồm [`meo`]
  // Kết quả mong đợi: danh sách đầy đủ cập nhật `sortOrder` thành công; danh sách không khớp tập anh em bị từ chối với 422 `REORDER_MISMATCH`
  it('writes the given order and refuses a list that is not exactly the siblings', async () => {
    const t = await tree();

    // Đổi thứ tự hợp lệ với đầy đủ toàn bộ danh mục con của `root`
    expect(
      (
        await t.as('put', '/reorder').send({
          parentId: t.root.id,
          ids: [t.meo.id, t.cho.id],
        })
      ).status,
    ).toBe(200);

    const rows = await prisma.category.findMany({
      where: { parentId: t.root.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(rows.map((r) => r.slug)).toEqual(['meo', 'cho']);

    // Danh sách thiếu `cho` -> báo lỗi không khớp danh sách anh em
    const bad = await t.as('put', '/reorder').send({
      parentId: t.root.id,
      ids: [t.meo.id],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('REORDER_MISMATCH');
  });
});

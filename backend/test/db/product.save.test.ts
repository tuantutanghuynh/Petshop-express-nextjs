// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
} from './helpers/factories';
import { call, LEAK } from './helpers/http';

// ============================================================================
// Kiểm thử 2 API lưu trọn gói từ form quản trị sản phẩm (audit 2026-12-13: T-8):
//   1. PATCH /products/:id/with-variants → `{ ...fields, variants: [...] }`
//      - Dòng có `id` cập nhật biến thể tương ứng (chỉ các field được gửi lên);
//      - Dòng không có `id` tạo mới biến thể (kèm bút toán tồn kho OPENING);
//      - Biến thể không nằm trong danh sách được giữ nguyên;
//      - Chạy trong 1 transaction nguyên tử: hoặc lưu toàn bộ, hoặc không lưu gì.
//   2. PUT /products/:id/images/order → `{ ids: [...] }`
//      - Cập nhật thứ tự toàn bộ ảnh sản phẩm trong 1 lần (ảnh đầu là ảnh bìa).
// ============================================================================

/**
 * Helper dựng dữ liệu mẫu: 1 thương hiệu, 1 sản phẩm ("Hạt cũ", slug "hat-cu")
 * gồm 2 biến thể `A` (50k) và `B` (90k), token admin, cùng 2 hàm tiện ích:
 * - `save(body, id)`: gọi PATCH lưu sản phẩm kèm biến thể;
 * - `read()`: đọc trực tiếp lại sản phẩm, biến thể và redirect từ DB để đối chiếu.
 */
async function setup() {
  const { child } = await createBrand();
  const product = await createProduct(child.id, {
    name: 'Hạt cũ',
    slug: 'hat-cu',
    variants: [
      { sku: 'A', price: 50_000, stock: 5 },
      { sku: 'B', price: 90_000, stock: 5 },
    ],
  });
  const { token } = await createAdmin();

  const save = (body: object, id = product.id) =>
    call('patch', `/api/v1/products/${id}/with-variants`, { token }).send(body);

  const read = () =>
    prisma.product.findUniqueOrThrow({
      where: { id: product.id },
      include: {
        variants: { orderBy: { sku: 'asc' } },
        slugRedirects: true,
      },
    });

  return {
    product,
    a: product.variants[0],
    b: product.variants[1],
    token,
    save,
    read,
  };
}

// Nhóm kịch bản kiểm thử API lưu đồng thời thông tin sản phẩm và danh sách biến thể
describe('saving a product with its variants', () => {
  // Bối cảnh: sản phẩm có 2 biến thể A (50k) và B (90k).
  // Hành động: gửi 1 request đổi tên/slug, sửa giá & nhãn biến thể A, giữ nguyên B,
  // và thêm mới biến thể C (40k, tồn kho 7).
  // Kết quả: trả 200; cập nhật đúng `searchName`, `minPrice` (40k), tạo redirect cho
  // slug cũ `hat-cu`, lưu đầy đủ 3 biến thể và mở sổ kho (`OPENING`) cho biến thể C.
  it('saves fields, changed variants and new variants together', async () => {
    const t = await setup();

    // Gọi API lưu thông tin sản phẩm cùng biến thể sửa đổi và biến thể thêm mới
    const res = await t.save({
      name: 'Hạt mới',
      slug: 'hat-moi',
      variants: [
        { id: t.a.id, price: 60_000, label: 'Gói 1kg' },
        { id: t.b.id },
        { sku: 'C', price: 40_000, label: 'Gói 500g', stockQuantity: 7 },
      ],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      name: 'Hạt mới',
      slug: 'hat-moi',
      minPrice: 40_000,
    });

    // Kiểm tra lại dữ liệu thực tế đã lưu trong DB
    const p = await t.read();
    expect(p.searchName).toBe('hat moi');
    expect(p.slugRedirects.map((r) => r.oldSlug)).toEqual(['hat-cu']);
    expect(
      p.variants.map((v) => [
        v.sku,
        v.price,
        v.stockQuantity,
        v.variantAttributes,
      ]),
    ).toEqual([
      ['A', 60_000, 5, { label: 'Gói 1kg' }],
      ['B', 90_000, 5, {}],
      ['C', 40_000, 7, { label: 'Gói 500g' }],
    ]);

    // Biến thể mới tạo phải được ghi bút toán tồn kho đầu kỳ (OPENING) trong sổ kho
    expect(
      await prisma.inventoryMovement.findMany({
        where: { sku: 'C' },
        select: { delta: true, reason: true },
      }),
    ).toEqual([{ delta: 7, reason: 'OPENING' }]);
  });

  // Bối cảnh: một sản phẩm khác đã dùng SKU `TAKEN`; lưu snapshot DB trước khi gọi API.
  // Hành động: gửi request đổi tên/slug, sửa A, tạo `NEW-1` và tạo thêm 1 biến thể trùng `TAKEN`.
  // Kết quả: trả về 409 `SKU_TAKEN` và transaction rollback hoàn toàn — toàn bộ sản phẩm
  // và biến thể trong DB giống hệt trạng thái `before`.
  it('saves nothing when one variant cannot be saved', async () => {
    const t = await setup();
    const taken = await createProduct(t.product.categoryId, {
      variants: [{ sku: 'TAKEN' }],
    });
    const before = await t.read();

    const res = await t.save({
      name: 'Hạt mới',
      slug: 'hat-moi',
      variants: [
        { id: t.a.id, price: 1 },
        { sku: 'NEW-1', price: 10 },
        { sku: taken.variants[0].sku, price: 10 },
      ],
    });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'SKU_TAKEN',
      message: 'SKU đã tồn tại: TAKEN',
    });
    // Đảm bảo không có bất kỳ thay đổi nửa vời nào lọt vào DB
    expect(await t.read()).toEqual(before);
  });

  // Bối cảnh: sản phẩm ban đầu và một sản phẩm khác cùng danh mục.
  // Hành động: lần lượt gửi các payload lỗi: trùng SKU ngay trong cùng request, cố sửa
  // `stockQuantity` của biến thể cũ, giá âm, thiếu SKU khi tạo mới, sai kiểu dữ liệu mảng
  // `variants`, và truyền ID biến thể của sản phẩm khác.
  // Kết quả: mỗi trường hợp đều trả đúng mã lỗi (422 hoặc 404 `VARIANT_NOT_FOUND`),
  // chỉ rõ `path` lỗi khi validate, và dữ liệu DB vẫn giữ nguyên như `before`.
  it('refuses the same SKU twice, a stock change, bad prices and a variant of another product', async () => {
    const t = await setup();
    const other = await createProduct(t.product.categoryId);
    const before = await t.read();

    // Trùng SKU trong chính danh sách gửi lên → 422 DUPLICATE_SKU
    const twice = await t.save({
      variants: [
        { sku: 'X', price: 1 },
        { sku: 'X', price: 2 },
      ],
    });
    expect([twice.status, twice.body.error.code]).toEqual([
      422,
      'DUPLICATE_SKU',
    ]);

    // Không cho phép sửa trực tiếp tồn kho của biến thể đã tồn tại qua form lưu sản phẩm
    expect(
      (await t.save({ variants: [{ id: t.a.id, stockQuantity: 99 }] })).status,
    ).toBe(422);

    // Giá âm hoặc thiếu SKU khi tạo biến thể mới → trả đúng đường dẫn field bị lỗi
    expect(
      (
        await t.save({
          variants: [{ id: t.a.id }, { sku: 'Y', price: -1 }],
        })
      ).body.error.details[0].path,
    ).toBe('variants[1].price');
    expect(
      (await t.save({ variants: [{ price: 5 }] })).body.error.details[0].path,
    ).toBe('variants[0].sku');

    // Sai định dạng mảng `variants` hoặc sai kiểu `id` → đều trả 422
    for (const variants of [
      'x',
      [null],
      ['x'],
      [{ id: 5 }],
      [{ id: { not: '' }, price: 1 }],
    ])
      expect((await t.save({ variants })).status).toBe(422);

    // Gửi ID biến thể thuộc sản phẩm khác → 404 VARIANT_NOT_FOUND
    const foreign = await t.save({
      name: 'Không lưu',
      variants: [{ id: other.variants[0].id, price: 1 }],
    });
    expect([foreign.status, foreign.body.error.code]).toEqual([
      404,
      'VARIANT_NOT_FOUND',
    ]);

    // Toàn bộ các lần gọi lỗi đều không làm thay đổi DB
    expect(await t.read()).toEqual(before);
  });

  // Bối cảnh: có thêm 1 cửa hàng khác (`gomsu`) với sản phẩm riêng và 1 tài khoản khách hàng.
  // Hành động: gọi API không có token, bằng token khách hàng, và bằng token admin lên sản phẩm shop khác.
  // Kết quả: không token → 401; khách hàng → 403; sản phẩm shop khác → 404 và không rò rỉ thông tin nhạy cảm.
  it('is for the admin of the shop only', async () => {
    const t = await setup();
    const { child } = await createBrand('gomsu');
    const pottery = await createProduct(child.id);
    const customer = await createUser();

    expect(
      (
        await call('patch', `/api/v1/products/${t.product.id}/with-variants`).send(
          { variants: [] },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await call('patch', `/api/v1/products/${t.product.id}/with-variants`, {
          token: customer.token,
        }).send({ variants: [] })
      ).status,
    ).toBe(403);

    const foreign = await t.save({ name: 'x', variants: [] }, pottery.id);
    expect(foreign.status).toBe(404);
    expect(JSON.stringify(foreign.body)).not.toMatch(LEAK);
  });
});

// Nhóm kịch bản kiểm thử API sắp xếp lại thứ tự hình ảnh sản phẩm
describe('photo order', () => {
  // Bối cảnh: sản phẩm có 3 hình ảnh theo thứ tự ban đầu [0, 1, 2].
  // Hành động: gửi thứ tự mới hợp lệ `[2, 0, 1]`, sau đó thử nhiều danh sách sai
  // (thiếu ảnh, trùng ảnh, ID không tồn tại, chuỗi, mảng số).
  // Kết quả: danh sách hợp lệ trả 200 và cập nhật đúng thứ tự trong DB; mọi danh sách
  // không khớp đều bị từ chối 422 và giữ nguyên thứ tự đã lưu trước đó.
  it('stores the whole order at once and refuses a list that does not match the product', async () => {
    // Chuẩn bị 3 hình ảnh cho sản phẩm theo thứ tự position 0, 1, 2
    const t = await setup();
    const ids: string[] = [];
    for (const n of [0, 1, 2])
      ids.push(
        (
          await prisma.productImage.create({
            data: {
              productId: t.product.id,
              url: `https://x/${n}.jpg`,
              position: n,
            },
          })
        ).id,
      );

    // Helper gọi API cập nhật thứ tự ảnh và helper đọc thứ tự ảnh hiện tại từ DB
    const put = (list: unknown) =>
      call('put', `/api/v1/products/${t.product.id}/images/order`, {
        token: t.token,
      }).send({ ids: list });
    const order = async () =>
      (
        await prisma.productImage.findMany({
          where: { productId: t.product.id },
          orderBy: { position: 'asc' },
        })
      ).map((i) => i.id);

    // Đổi thứ tự thành [ids[2], ids[0], ids[1]] thành công
    expect((await put([ids[2], ids[0], ids[1]])).status).toBe(200);
    expect(await order()).toEqual([ids[2], ids[0], ids[1]]);

    // Từ chối các danh sách không khớp đủ/đúng bộ ảnh của sản phẩm (422)
    for (const bad of [
      [ids[0]],
      [ids[0], ids[0], ids[1]],
      [ids[0], ids[1], 'nope'],
      'x',
      [1, 2, 3],
    ])
      expect((await put(bad)).status).toBe(422);

    // Xác minh thứ tự ảnh trong DB không hề bị hỏng sau các request lỗi
    expect(await order()).toEqual([ids[2], ids[0], ids[1]]);
  });
});

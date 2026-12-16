// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { PRODUCT_STATUS } from '../../constants/product';
import prisma from '../../services/prisma';
import { LEAK, call } from './helpers/http';
import {
  createAdmin,
  createBrand,
  createProduct,
  createUser,
} from './helpers/factories';

// ============================================================================
// Kiểm thử tính năng "Thường mua kèm" (spec 2026-11-10, ADR-026):
//   - Phía Admin (`PUT /api/v1/products/:id/related`): chọn tối đa 4 sản phẩm gợi ý
//     mua kèm theo đúng thứ tự mong muốn; liên kết chỉ có 1 chiều.
//   - Phía Storefront (`GET /api/v1/products/:slug`): chỉ hiển thị các sản phẩm gợi ý
//     đang mở bán (`active`), giữ nguyên thứ tự và sắp xếp biến thể theo giá tăng dần.
// ============================================================================

/**
 * Helper chuẩn bị dữ liệu mẫu: 1 admin, 1 thương hiệu, 1 sản phẩm chính ("Hạt mèo")
 * và 5 sản phẩm phụ dùng để thử các tình huống gợi ý mua kèm.
 */
async function setup() {
  const admin = await createAdmin();
  const { child } = await createBrand();
  const make = (name: string, status: string = PRODUCT_STATUS.ACTIVE) =>
    createProduct(child.id, { name, status });

  const main = await make('Hạt mèo');
  const [pate, cat, toy, bowl, extra] = await Promise.all([
    make('Pate mèo'),
    make('Cát mèo'),
    make('Đồ chơi'),
    make('Bát ăn'),
    make('Lược'),
  ]);

  return { admin, child, main, pate, cat, toy, bowl, extra, make };
}

// Các helper gọi nhanh API thiết lập mua kèm, đọc chi tiết phía admin và đọc chi tiết công khai
const put = (token: string, id: string, ids: unknown) =>
  call('put', `/api/v1/products/${id}/related`, { token }).send({ ids });

const adminGet = (token: string, id: string) =>
  call('get', `/api/v1/products/admin/${id}`, { token });

const publicGet = (slug: string) => call('get', `/api/v1/products/${slug}`);

// Nhóm kịch bản kiểm thử API admin cấu hình danh sách sản phẩm mua kèm
describe('PUT /products/:id/related', () => {
  // Bối cảnh: sản phẩm chính chưa có sản phẩm mua kèm nào.
  // Hành động: lưu danh sách [cat, pate], sau đó thay thế bằng [toy], rồi gửi mảng rỗng [].
  // Kết quả: thứ tự được lưu chính xác như admin chọn, lần lưu sau thay thế hoàn toàn
  // lần trước, và gửi mảng rỗng sẽ xóa sạch các bản ghi trong bảng `productRelated`.
  it('saves the suggestions in the chosen order and replaces them on the next save', async () => {
    const s = await setup();

    // Lưu lần đầu với 2 sản phẩm theo thứ tự [Cát mèo, Pate mèo]
    const res = await put(s.admin.token, s.main.id, [s.cat.id, s.pate.id]);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { id: string }) => r.id)).toEqual([
      s.cat.id,
      s.pate.id,
    ]);
    expect((await adminGet(s.admin.token, s.main.id)).body.data.related).toEqual([
      { id: s.cat.id, name: 'Cát mèo', slug: s.cat.slug, status: 'active' },
      { id: s.pate.id, name: 'Pate mèo', slug: s.pate.slug, status: 'active' },
    ]);

    // Lưu lần 2 → ghi đè toàn bộ danh sách cũ chỉ còn [Đồ chơi]
    await put(s.admin.token, s.main.id, [s.toy.id]);
    expect(
      (await adminGet(s.admin.token, s.main.id)).body.data.related.map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([s.toy.id]);

    // Lưu mảng rỗng → xóa toàn bộ liên kết mua kèm trong DB
    await put(s.admin.token, s.main.id, []);
    expect(await prisma.productRelated.count()).toBe(0);
  });

  // Bối cảnh: admin gán `pate` vào danh sách mua kèm của `main`.
  // Hành động: kiểm tra danh sách mua kèm của `pate`.
  // Kết quả: vẫn là mảng rỗng `[]` (quan hệ mua kèm chỉ có 1 chiều, không tự đối xứng).
  it('is one-way: the suggested product does not suggest back', async () => {
    const s = await setup();

    await put(s.admin.token, s.main.id, [s.pate.id]);

    expect((await adminGet(s.admin.token, s.pate.id)).body.data.related).toEqual(
      [],
    );
  });

  // Bối cảnh: admin gửi danh sách `ids` vi phạm quy tắc đầu vào (quá 4 sản phẩm, bị trùng,
  // tự trỏ vào chính sản phẩm đó, không phải mảng, hoặc chứa ID không tồn tại).
  // Hành động: gọi `PUT /products/:id/related`.
  // Kết quả: trả về 422 với lỗi gắn trên field `ids`, không rò rỉ thông tin nội bộ (`LEAK`),
  // và không ghi dữ liệu rác vào bảng `productRelated`.
  it.each([
    [
      'more than 4',
      (s: Awaited<ReturnType<typeof setup>>) => [
        s.pate.id,
        s.cat.id,
        s.toy.id,
        s.bowl.id,
        s.extra.id,
      ],
    ],
    [
      'the same product twice',
      (s: Awaited<ReturnType<typeof setup>>) => [s.pate.id, s.pate.id],
    ],
    [
      'the product itself',
      (s: Awaited<ReturnType<typeof setup>>) => [s.main.id],
    ],
    ['something that is not a list', () => 'abc'],
    [
      'an id that does not exist',
      () => ['00000000-0000-0000-0000-000000000000'],
    ],
  ])('refuses %s with 422 on ids', async (_name, ids) => {
    const s = await setup();

    const res = await put(s.admin.token, s.main.id, ids(s));

    expect(res.status).toBe(422);
    expect(
      res.body.error.details.map((d: { path: string }) => d.path),
    ).toContain('ids');
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    expect(await prisma.productRelated.count()).toBe(0);
  });

  // Bối cảnh: có một sản phẩm thuộc cửa hàng khác (`other-shop`).
  // Hành động: thử gợi ý sản phẩm của shop khác cho sản phẩm shop mình, và thử sửa
  // danh sách mua kèm trên chính sản phẩm của shop khác.
  // Kết quả: gợi ý hàng shop khác bị từ chối 422; sửa sản phẩm shop khác trả về 404.
  it("refuses a product of another shop (422), and editing another shop's product is 404", async () => {
    const s = await setup();
    const other = await createBrand('other-shop');
    const foreign = await createProduct(other.child.id, {
      name: 'Hàng shop khác',
    });

    expect((await put(s.admin.token, s.main.id, [foreign.id])).status).toBe(422);
    expect((await put(s.admin.token, foreign.id, [s.pate.id])).status).toBe(404);
  });

  // Bối cảnh: người gọi không có token hoặc dùng token tài khoản khách hàng.
  // Hành động: gọi `PUT /products/:id/related`.
  // Kết quả: không có token → 401; khách hàng thường → 403.
  it('is 401 without a token and 403 for a customer', async () => {
    const s = await setup();
    const customer = await createUser();

    expect(
      (await call('put', `/api/v1/products/${s.main.id}/related`).send({ ids: [] }))
        .status,
    ).toBe(401);
    expect((await put(customer.token, s.main.id, [s.pate.id])).status).toBe(403);
  });

  // Bối cảnh: sản phẩm chính đang gợi ý [pate, cat].
  // Hành động: admin xóa sản phẩm `pate`.
  // Kết quả: liên kết tới `pate` tự động bị gỡ bỏ theo quan hệ DB, danh sách mua kèm
  // của sản phẩm chính chỉ còn lại `[cat]`.
  it('drops the link when the suggested product is deleted', async () => {
    const s = await setup();
    await put(s.admin.token, s.main.id, [s.pate.id, s.cat.id]);

    expect(
      (
        await call('delete', `/api/v1/products/${s.pate.id}`, {
          token: s.admin.token,
        })
      ).status,
    ).toBe(200);
    expect(
      (await adminGet(s.admin.token, s.main.id)).body.data.related.map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([s.cat.id]);
  });
});

// Nhóm kịch bản kiểm thử dữ liệu sản phẩm mua kèm trả về ở API chi tiết công khai
describe('GET /products/:slug related', () => {
  // Bối cảnh: danh sách mua kèm của sản phẩm chính gồm [cat (có thêm biến thể giá rẻ 10k),
  // hidden (bản nháp `draft`), pate].
  // Hành động: gọi API công khai `GET /api/v1/products/:slug`.
  // Kết quả: chỉ trả về các sản phẩm đang bán (`cat`, `pate`) theo đúng thứ tự, bỏ qua bản nháp;
  // biến thể của từng sản phẩm được sắp xếp tăng dần theo giá và chỉ trả về đúng các trường công khai.
  it('lists the suggestions on sale, in order, with images and variants sorted by price', async () => {
    const s = await setup();

    // Tạo thêm 1 sản phẩm bản nháp và 1 biến thể giá rẻ (10.000đ) cho "Cát mèo"
    const hidden = await s.make('Bản nháp', PRODUCT_STATUS.DRAFT);
    await prisma.productVariant.create({
      data: {
        productId: s.cat.id,
        sku: 'CAT-CHEAP',
        variantKey: 'CAT-CHEAP',
        price: 10_000,
        stockQuantity: 3,
      },
    });
    await put(s.admin.token, s.main.id, [s.cat.id, hidden.id, s.pate.id]);

    // Gọi API công khai đọc chi tiết sản phẩm chính
    const res = await publicGet(s.main.slug);
    expect(res.status).toBe(200);

    const related = res.body.data.related as {
      id: string;
      slug: string;
      name: string;
      images: unknown[];
      variants: { price: number }[];
    }[];

    // Bản nháp bị lọc bỏ, giữ đúng thứ tự [cat, pate]
    expect(related.map((r) => r.id)).toEqual([s.cat.id, s.pate.id]);
    // Biến thể của "Cát mèo" sắp xếp theo giá tăng dần (10k trước 50k mặc định)
    expect(related[0].variants.map((v) => v.price)).toEqual([10_000, 50_000]);
    // Đảm bảo chỉ trả về đúng danh sách field công khai cho phép
    expect(Object.keys(related[0]).sort()).toEqual([
      'brand',
      'id',
      'images',
      'name',
      'slug',
      'variants',
    ]);
  });

  // Bối cảnh: sản phẩm chưa được gắn sản phẩm mua kèm nào.
  // Hành động: gọi API chi tiết công khai.
  // Kết quả: trường `related` là mảng rỗng `[]`.
  it('is an empty list for a product without suggestions', async () => {
    const s = await setup();

    expect((await publicGet(s.main.slug)).body.data.related).toEqual([]);
  });
});

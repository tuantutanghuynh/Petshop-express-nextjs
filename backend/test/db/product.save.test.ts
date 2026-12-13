import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { createAdmin, createBrand, createProduct, createUser } from './helpers/factories';
import { call, LEAK } from './helpers/http';

// Saving the admin product form and its photo order in one request (audit 2026-12-13: T-8).
//   PATCH /products/:id/with-variants  → { ...fields, variants: [every row of the form, in order] }
//     a row with `id` changes that variant (only the fields sent), a row without one is created;
//     a variant not listed is left alone. All of it is saved, or none of it.
//   PUT /products/:id/images/order     → { ids: every photo id, cover first }

async function setup() {
  const { child } = await createBrand();
  const product = await createProduct(child.id, { name: 'Hạt cũ', slug: 'hat-cu', variants: [{ sku: 'A', price: 50_000, stock: 5 }, { sku: 'B', price: 90_000, stock: 5 }] });
  const { token } = await createAdmin();
  const save = (body: object, id = product.id) => call('patch', `/api/v1/products/${id}/with-variants`, { token }).send(body);
  const read = () => prisma.product.findUniqueOrThrow({ where: { id: product.id }, include: { variants: { orderBy: { sku: 'asc' } }, slugRedirects: true } });
  return { product, a: product.variants[0], b: product.variants[1], token, save, read };
}

describe('saving a product with its variants', () => {
  it('saves fields, changed variants and new variants together', async () => {
    const t = await setup();
    const res = await t.save({
      name: 'Hạt mới', slug: 'hat-moi',
      variants: [{ id: t.a.id, price: 60_000, label: 'Gói 1kg' }, { id: t.b.id }, { sku: 'C', price: 40_000, label: 'Gói 500g', stockQuantity: 7 }],
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Hạt mới', slug: 'hat-moi', minPrice: 40_000 });
    const p = await t.read();
    expect(p.searchName).toBe('hat moi');
    expect(p.slugRedirects.map((r) => r.oldSlug)).toEqual(['hat-cu']);
    expect(p.variants.map((v) => [v.sku, v.price, v.stockQuantity, v.variantAttributes])).toEqual([
      ['A', 60_000, 5, { label: 'Gói 1kg' }], ['B', 90_000, 5, {}], ['C', 40_000, 7, { label: 'Gói 500g' }],
    ]);
    // A new variant starts its stock ledger.
    expect(await prisma.inventoryMovement.findMany({ where: { sku: 'C' }, select: { delta: true, reason: true } })).toEqual([{ delta: 7, reason: 'OPENING' }]);
  });

  it('saves nothing when one variant cannot be saved', async () => {
    const t = await setup();
    const taken = await createProduct(t.product.categoryId, { variants: [{ sku: 'TAKEN' }] });
    const before = await t.read();
    const res = await t.save({
      name: 'Hạt mới', slug: 'hat-moi',
      variants: [{ id: t.a.id, price: 1 }, { sku: 'NEW-1', price: 10 }, { sku: taken.variants[0].sku, price: 10 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'SKU_TAKEN', message: 'SKU đã tồn tại: TAKEN' });
    expect(await t.read()).toEqual(before);
  });

  it('refuses the same SKU twice, a stock change, bad prices and a variant of another product', async () => {
    const t = await setup();
    const other = await createProduct(t.product.categoryId);
    const before = await t.read();
    const twice = await t.save({ variants: [{ sku: 'X', price: 1 }, { sku: 'X', price: 2 }] });
    expect([twice.status, twice.body.error.code]).toEqual([422, 'DUPLICATE_SKU']);
    expect((await t.save({ variants: [{ id: t.a.id, stockQuantity: 99 }] })).status).toBe(422);
    expect((await t.save({ variants: [{ id: t.a.id }, { sku: 'Y', price: -1 }] })).body.error.details[0].path).toBe('variants[1].price');
    expect((await t.save({ variants: [{ price: 5 }] })).body.error.details[0].path).toBe('variants[0].sku');
    for (const variants of ['x', [null], ['x'], [{ id: 5 }], [{ id: { not: '' }, price: 1 }]]) expect((await t.save({ variants })).status).toBe(422);
    const foreign = await t.save({ name: 'Không lưu', variants: [{ id: other.variants[0].id, price: 1 }] });
    expect([foreign.status, foreign.body.error.code]).toEqual([404, 'VARIANT_NOT_FOUND']);
    expect(await t.read()).toEqual(before);
  });

  it('is for the admin of the shop only', async () => {
    const t = await setup();
    const { child } = await createBrand('gomsu');
    const pottery = await createProduct(child.id);
    const customer = await createUser();
    expect((await call('patch', `/api/v1/products/${t.product.id}/with-variants`).send({ variants: [] })).status).toBe(401);
    expect((await call('patch', `/api/v1/products/${t.product.id}/with-variants`, { token: customer.token }).send({ variants: [] })).status).toBe(403);
    const foreign = await t.save({ name: 'x', variants: [] }, pottery.id);
    expect(foreign.status).toBe(404);
    expect(JSON.stringify(foreign.body)).not.toMatch(LEAK);
  });
});

describe('photo order', () => {
  it('stores the whole order at once and refuses a list that does not match the product', async () => {
    const t = await setup();
    const ids: string[] = [];
    for (const n of [0, 1, 2]) ids.push((await prisma.productImage.create({ data: { productId: t.product.id, url: `https://x/${n}.jpg`, position: n } })).id);
    const put = (list: unknown) => call('put', `/api/v1/products/${t.product.id}/images/order`, { token: t.token }).send({ ids: list });
    const order = async () => (await prisma.productImage.findMany({ where: { productId: t.product.id }, orderBy: { position: 'asc' } })).map((i) => i.id);

    expect((await put([ids[2], ids[0], ids[1]])).status).toBe(200);
    expect(await order()).toEqual([ids[2], ids[0], ids[1]]);
    for (const bad of [[ids[0]], [ids[0], ids[0], ids[1]], [ids[0], ids[1], 'nope'], 'x', [1, 2, 3]]) expect((await put(bad)).status).toBe(422);
    expect(await order()).toEqual([ids[2], ids[0], ids[1]]);
  });
});

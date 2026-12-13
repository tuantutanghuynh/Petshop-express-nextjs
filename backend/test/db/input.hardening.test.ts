import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ORDER_CREATE_LIMIT_PER_HOUR } from '../../constants/rateLimit';
import { PRODUCT_STATUS } from '../../constants/product';
import prisma from '../../services/prisma';
import { createAdmin, createBrand, createProduct, createUser, fillCart, orderBody } from './helpers/factories';
import { call } from './helpers/http';

// Audit 2026-12-13, wave 2: the parts that need a real database.
afterEach(() => { vi.restoreAllMocks(); });

const guest = { customerName: 'Lê Minh', phone: '0912345678', address: 'Q.3, TP.HCM' };
const quote = (body: object, brand?: string) => call('post', '/api/v1/quote-requests', { brand }).send({ ...guest, ...body });

describe('quote requests only take what this shop sells (S-1)', () => {
  it.each([PRODUCT_STATUS.DRAFT, PRODUCT_STATUS.ARCHIVED])('a %s product cannot be read through a quote', async (status) => {
    const { child } = await createBrand();
    const hidden = await createProduct(child.id, { status, name: 'Hàng chưa công bố' });
    const res = await quote({ items: [{ variantId: hidden.variants[0].id, quantity: 1 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ITEMS_UNAVAILABLE');
    expect(await prisma.quoteRequest.count()).toBe(0);
  });

  it('nor one of another storefront', async () => {
    await createBrand();
    const other = await createBrand('gomsu');
    const p = await createProduct(other.child.id);
    expect((await quote({ items: [{ variantId: p.variants[0].id, quantity: 1 }] })).body.error.code).toBe('ITEMS_UNAVAILABLE');
  });

  it('a hidden item is left out and the rest of the request goes through', async () => {
    const { child } = await createBrand();
    const ok = await createProduct(child.id);
    const hidden = await createProduct(child.id, { status: PRODUCT_STATUS.DRAFT });
    expect((await quote({ items: [ok, hidden].map((p) => ({ variantId: p.variants[0].id, quantity: 1 })) })).status).toBe(201);
    expect((await prisma.quoteRequest.findFirstOrThrow()).items).toHaveLength(1);
  });
});

describe('quote request fields (S-9)', () => {
  it('broken items are 4xx, not 500, and quantities are whole numbers', async () => {
    const { child } = await createBrand();
    const variantId = (await createProduct(child.id)).variants[0].id;
    for (const items of [[null], ['x'], [{ variantId: { not: '' } }], [{ variantId: 5 }]]) {
      expect((await quote({ items })).status).toBe(400);
    }
    expect((await quote({ items: [null, { variantId, quantity: 1.5 }] })).status).toBe(201);
    expect((await prisma.quoteRequest.findFirstOrThrow()).items).toMatchObject([{ quantity: 1 }]);
  });

  it.each([['address', 'a'.repeat(301)], ['note', 'a'.repeat(1001)], ['customerName', 'a'.repeat(101)], ['email', 'not-an-email']])('refuses a bad %s', async (field, value) => {
    const { child } = await createBrand();
    const variantId = (await createProduct(child.id)).variants[0].id;
    const res = await quote({ items: [{ variantId, quantity: 1 }], [field]: value });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].path).toBe(field);
  });

  it.each([['null', null], ['an empty text', ''], ['a text', '100'], ['3 billion', 3_000_000_000], ['a list', [5]]])('closing with %s as the amount is refused', async (_n, finalAmount) => {
    const { child } = await createBrand();
    const admin = await createAdmin();
    const variantId = (await createProduct(child.id)).variants[0].id;
    const { id } = (await quote({ items: [{ variantId, quantity: 1 }] })).body.data;
    const res = await call('patch', `/api/v1/quote-requests/admin/${id}/status`, { token: admin.token }).send({ status: 'CLOSED', finalAmount });
    expect(res.status).toBe(400);
    expect((await prisma.quoteRequest.findFirstOrThrow()).status).toBe('NEW');
  });
});

describe('signing in and resetting a password do not reveal who has an account (S-7)', () => {
  it('reset answers the same for an unknown address and for a wrong token', async () => {
    const u = await createUser();
    const reset = (email: string) => call('post', '/api/v1/auth/reset-password', { brand: null }).send({ email, token: 'wrong', newPassword: 'NewPass#456' });
    const known = await reset(u.email);
    const unknown = await reset('nobody@example.com');
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
  });

  it('login hashes the password for an unknown address too, so both take the same time', async () => {
    const compare = vi.spyOn(bcrypt, 'compare');
    const res = await call('post', '/api/v1/auth/login', { brand: null }).send({ email: 'nobody@example.com', password: 'Secret#123' });
    expect(res.status).toBe(401);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(bcrypt.getRounds(compare.mock.calls[0][1])).toBe(10); // the cost register uses
  });
});

describe('placing orders', () => {
  const order = (token: string, over: object = {}) => call('post', '/api/v1/orders', { token }).send({ ...orderBody('COD'), ...over });

  it.each([['fullName', { a: 1 }], ['phone', ['1']], ['addressLine', 'a'.repeat(301)], ['city', 'a'.repeat(101)]])('refuses a bad %s in the address (S-9)', async (field, value) => {
    const { child } = await createBrand();
    const u = await createUser();
    const p = await createProduct(child.id);
    await fillCart(u.id, [{ variantId: p.variants[0].id, quantity: 1 }]);
    const res = await order(u.token, { shippingAddress: { ...orderBody().shippingAddress, [field]: value } });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].path).toBe(`shippingAddress.${field}`);
  });

  it('is limited per account, not per address, and failed tries do not count (S-16)', async () => {
    const { child } = await createBrand();
    const [u, other] = [await createUser(), await createUser()];
    const variantId = (await createProduct(child.id, { variants: [{ stock: 500 }] })).variants[0].id;
    for (let i = 0; i < 3; i += 1) expect((await order(u.token)).status).toBe(422); // empty cart
    for (let i = 0; i < ORDER_CREATE_LIMIT_PER_HOUR; i += 1) {
      await fillCart(u.id, [{ variantId, quantity: 1 }]);
      expect((await order(u.token)).status).toBe(201);
    }
    await fillCart(u.id, [{ variantId, quantity: 1 }]);
    const blocked = await order(u.token);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    await fillCart(other.id, [{ variantId, quantity: 1 }]);
    expect((await order(other.token)).status).toBe(201);
  });
});

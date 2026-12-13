import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { countRows, pool, variantStock } from './helpers/db';
import { createAdmin, createBrand, createProduct, createUser, fillCart, orderBody } from './helpers/factories';
import { call } from './helpers/http';

// Findings of the second review of audit waves 1–3 (2026-12-13). The lock-order tests play one side
// of the race by hand on a raw connection, so the unlucky order of events happens every time.

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Runs `fn` on its own connection inside a transaction and always gives the connection back.
async function inTransaction<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<unknown>, commit: () => Promise<unknown>) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return await fn((sql, params) => client.query(sql, params), () => client.query('COMMIT'));
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

describe('lock order', () => {
  it('using a reset link while a new link is being requested does not deadlock', async () => {
    const user = await createUser({ email: 'mai@example.com' });
    const token = 'a'.repeat(64);
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) },
    });
    const res = await inTransaction(async (q, commit) => {
      // What requestPasswordReset does: the user first, then the tokens.
      await q('SELECT 1 FROM "User" WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
      const resetting = call('post', '/api/v1/auth/reset-password', { brand: null }).send({ email: user.email, token, newPassword: 'NewPass#123' }).then((r) => r);
      await pause(700); // long enough for its bcrypt hash and its first statement
      await q('DELETE FROM "PasswordResetToken" WHERE "userId" = $1', [user.id]);
      await commit();
      return resetting;
    });
    expect(res.status).toBe(400); // the newer request replaced the link
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  async function twoVariants() {
    const { child } = await createBrand();
    const product = await createProduct(child.id, { slug: 'hat-cu', variants: [{ stock: 5 }, { stock: 5 }] });
    const [low, high] = product.variants.map((v) => v.id).sort();
    const { token } = await createAdmin();
    const save = (body: object) => call('patch', `/api/v1/products/${product.id}/with-variants`, { token }).send(body).then((r) => r);
    return { product, low, high, token, save };
  }
  const HOLD = 'UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" + 1 WHERE id = $1';

  it('saving several variants does not deadlock with an order for the same variants', async () => {
    const t = await twoVariants();
    const res = await inTransaction(async (q, commit) => {
      await q(HOLD, [t.low]); // checkout takes variants by ascending id
      const saving = t.save({ variants: [{ id: t.high, price: 70_000 }, { id: t.low, price: 60_000 }] });
      await pause(500);
      await q(HOLD, [t.high]);
      await commit();
      return saving;
    });
    expect(res.status).toBe(200);
    expect((await variantStock(t.low)).reserved).toBe(1);
    expect((await variantStock(t.high)).reserved).toBe(1);
  });

  it('a variant listed without changes is not written, so it does not wait for an order on it', async () => {
    const t = await twoVariants();
    const status = await inTransaction(async (q, commit) => {
      await q(HOLD, [t.high]);
      const saving = t.save({ variants: [{ id: t.low, price: 60_000 }, { id: t.high }] });
      const first = await Promise.race([saving.then((r) => r.status), pause(1500).then(() => 'waiting')]);
      await commit();
      await saving;
      return first;
    });
    expect(status).toBe(200);
  });

  it.each(['with-variants', 'fields only'])('changing the slug right after someone else did keeps every former address (%s)', async (kind) => {
    const t = await twoVariants();
    const res = await inTransaction(async (q, commit) => {
      await q('SELECT 1 FROM "Product" WHERE id = $1 FOR UPDATE', [t.product.id]);
      const saving = kind === 'with-variants'
        ? t.save({ slug: 'hat-ba', variants: [] })
        : call('patch', `/api/v1/products/${t.product.id}`, { token: t.token }).send({ slug: 'hat-ba' }).then((r) => r);
      await pause(400);
      await q('INSERT INTO "ProductSlugRedirect" ("oldSlug", "productId") VALUES ($1, $2)', ['hat-cu', t.product.id]);
      await q('UPDATE "Product" SET slug = $1 WHERE id = $2', ['hat-hai', t.product.id]);
      await commit();
      return saving;
    });
    expect(res.status).toBe(200);
    const redirects = await prisma.productSlugRedirect.findMany({ orderBy: { oldSlug: 'asc' } });
    expect(redirects.map((r) => r.oldSlug)).toEqual(['hat-cu', 'hat-hai']);
  });
});

describe('a request without a body', () => {
  it('never answers 500, and logging out still succeeds', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();
    const status = async (m: 'post' | 'patch' | 'put', path: string) => (await call(m, `/api/v1${path}`, { token })).status;
    expect(await status('post', '/auth/logout')).toBe(200);
    expect(await status('post', '/contact')).toBe(400);
    expect(await status('post', '/quote-requests')).toBe(400);
    expect(await status('patch', '/settings')).toBe(422);
    expect(await status('post', `/categories/${child.id}/attributes`)).toBe(400);
    expect(await status('patch', `/products/${product.id}`)).toBe(200); // nothing sent, nothing changed
    const text = await call('post', '/api/v1/auth/logout').set('Content-Type', 'text/plain').send('x');
    expect(text.status).toBe(200);
  });
});

describe('input that slipped past the field rules', () => {
  it('a payment method sent as a list is refused by the field rule', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const u = await createUser();
    await fillCart(u.id, [{ variantId: product.variants[0].id, quantity: 1 }]);
    const res = await call('post', '/api/v1/orders', { token: u.token }).send({ ...orderBody(), paymentMethod: ['COD'] });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'paymentMethod' })]);
  });

  it.each([false, 0])('an optional contact field sent as %s is refused by the field rule', async (phone) => {
    const res = await call('post', '/api/v1/contact', { brand: null }).send({ name: 'Lan', email: 'lan@example.com', message: 'Chào shop', phone });
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'phone' })]);
  });

  it('an optional contact field left empty or null is accepted', async () => {
    for (const phone of ['', null, undefined]) {
      const res = await call('post', '/api/v1/contact', { brand: null }).send({ name: 'Lan', email: 'lan@example.com', message: 'Chào shop', phone, subject: '' });
      expect(res.status).toBe(201);
    }
  });

  it('spaces around a SKU are dropped on every way to add a variant', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();
    await call('patch', `/api/v1/products/${product.id}/with-variants`, { token }).send({ variants: [{ sku: '  W-1 ', price: 1000 }] }).expect(200);
    await call('post', `/api/v1/products/${product.id}/variants`, { token }).send({ sku: ' W-2 ', price: 1000 }).expect(201);
    expect(await countRows('ProductVariant', "sku IN ('W-1', 'W-2')")).toBe(2);
    await call('post', `/api/v1/products/${product.id}/variants`, { token }).send({ sku: '   ', price: 1000 }).expect(422);
    await call('post', `/api/v1/products/${product.id}/variants`, { token }).send({ sku: ['W-3'], price: 1000 }).expect(422);
  });
});

describe('orders of another shop', () => {
  it('cannot be confirmed or cancelled', async () => {
    const { child } = await createBrand();
    await createBrand('gomsu');
    const product = await createProduct(child.id, { variants: [{ stock: 5 }] });
    const u = await createUser();
    const admin = await createAdmin();
    await fillCart(u.id, [{ variantId: product.variants[0].id, quantity: 2 }]);
    const order = (await call('post', '/api/v1/orders', { token: u.token }).send(orderBody('BANK_TRANSFER'))).body.data;
    for (const action of ['confirm-payment', 'cancel']) {
      const res = await call('patch', `/api/v1/orders/admin/${order.id}/${action}`, { token: admin.token, brand: 'gomsu' });
      expect(res.status).toBe(404);
    }
    expect(await variantStock(product.variants[0].id)).toEqual({ stock: 5, reserved: 2 });
    expect((await call('patch', `/api/v1/orders/admin/${order.id}/cancel`, { token: admin.token })).status).toBe(200);
  });
});

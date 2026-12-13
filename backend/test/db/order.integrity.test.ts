import crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../services/prisma';
import { releaseExpiredOrders } from '../../workers/releaseExpiredOrders';
import { isBlocked, runConcurrently } from './helpers/concurrency';
import { countRows, orderRow, pool, variantStock, withTrigger } from './helpers/db';
import { createAdmin, createBrand, createProduct, createUser, fillCart, orderBody } from './helpers/factories';
import { call, LEAK } from './helpers/http';

// Orders and stock that must survive a bad row, a deleted product, a cancelled payment and an
// unlucky moment (audit 2026-12-13, wave 3: T-2, T-3, T-4, T-9).

afterEach(() => vi.restoreAllMocks());

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stockedProduct = async (variants: { stock?: number; price?: number }[] = [{ stock: 10 }]) =>
  createProduct((await createBrand()).child.id, { variants });

async function order(method: 'COD' | 'BANK_TRANSFER', lines: { variantId: string; quantity: number }[]) {
  const user = await createUser();
  await fillCart(user.id, lines);
  const res = await call('post', '/api/v1/orders', { token: user.token }).send(orderBody(method));
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string, user };
}
const expire = (id: string, minutesAgo: number) => prisma.order.update({ where: { id }, data: { expiresAt: new Date(Date.now() - minutesAgo * 60_000) } });
const admin = async () => (await createAdmin()).token;
const move = (token: string, id: string, action: string, brand?: string) => call('patch', `/api/v1/orders/admin/${id}/${action}`, { token, brand });

describe('expired orders', () => {
  it('one order that cannot be released does not keep the others from giving their stock back', async () => {
    const p = await stockedProduct();
    const line = [{ variantId: p.variants[0].id, quantity: 2 }];
    const [bad, good, alsoGood] = [await order('BANK_TRANSFER', line), await order('BANK_TRANSFER', line), await order('BANK_TRANSFER', line)];
    await expire(bad.id, 30); // the oldest, so it is handled first
    await expire(good.id, 20);
    await expire(alsoGood.id, 10);

    const released = await withTrigger('Order', 'UPDATE', `IF NEW.id = '${bad.id}' THEN RAISE EXCEPTION 'broken row'; END IF`, () => releaseExpiredOrders());

    expect(released).toBe(2);
    expect((await orderRow(good.id)).orderStatus).toBe('CANCELLED');
    expect((await orderRow(alsoGood.id)).orderStatus).toBe('CANCELLED');
    expect((await orderRow(bad.id)).orderStatus).toBe('PENDING_PAYMENT');
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 10, reserved: 2 });
    // Once the cause is gone the next run picks it up.
    expect(await releaseExpiredOrders()).toBe(1);
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 10, reserved: 0 });
  });
});

describe('adding to the cart while the same cart is checked out', () => {
  it('the added units are either ordered or still in the cart, never lost', async () => {
    const p = await stockedProduct();
    const user = await createUser();
    const cart = await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);

    const { add, ordered } = await withTrigger('CartItem', 'INSERT', 'PERFORM pg_sleep(0.4)', async () => {
      const adding = call('post', '/api/v1/cart/items', { token: user.token }).send({ variantId: p.variants[0].id, quantity: 2 }).then((r) => r);
      await pause(150); // the request is now between its cart write and its line write
      // What createOrder does: lock the cart, read the lines, empty it.
      const checkout = await pool.connect();
      try {
        await checkout.query('BEGIN');
        await checkout.query('SELECT id FROM "Cart" WHERE id = $1 FOR UPDATE', [cart.id]);
        const { rows } = await checkout.query<{ quantity: number }>('SELECT quantity FROM "CartItem" WHERE "cartId" = $1', [cart.id]);
        const addResult = await adding;
        await checkout.query('DELETE FROM "CartItem" WHERE "cartId" = $1', [cart.id]);
        await checkout.query('COMMIT');
        return { add: addResult, ordered: rows.reduce((s, r) => s + r.quantity, 0) };
      } finally {
        await checkout.query('ROLLBACK');
        checkout.release();
      }
    });

    expect(add.status).toBe(201);
    const left = (await prisma.cartItem.findMany({ where: { cartId: cart.id } })).reduce((s, i) => s + i.quantity, 0);
    expect(ordered + left).toBe(3);
  });

  it('holds at most 50 different products, and a product already inside can still be increased', async () => {
    const p = await stockedProduct(Array.from({ length: 51 }, () => ({ stock: 5 })));
    const user = await createUser();
    await fillCart(user.id, p.variants.slice(0, 50).map((v) => ({ variantId: v.id, quantity: 1 })));
    const add = (variantId: string) => call('post', '/api/v1/cart/items', { token: user.token }).send({ variantId, quantity: 1 });

    const refused = await add(p.variants[50].id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('CART_FULL');
    expect(await countRows('CartItem')).toBe(50);
    expect((await add(p.variants[0].id)).body.data).toMatchObject({ quantity: 2 });
  });
});

describe('deleting what customers are still paying for', () => {
  it('refuses to delete a variant or its product while units are held, and allows it afterwards', async () => {
    const p = await stockedProduct([{ stock: 5 }, { stock: 5 }]);
    const token = await admin();
    const held = await order('BANK_TRANSFER', [{ variantId: p.variants[0].id, quantity: 1 }]);

    for (const url of [`/api/v1/products/variants/${p.variants[0].id}`, `/api/v1/products/${p.id}`]) {
      const res = await call('delete', url, { token });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('VARIANT_HAS_PENDING_ORDERS');
    }
    expect(await countRows('ProductVariant')).toBe(2);
    expect(await countRows('OrderItem', '"variantId" IS NULL')).toBe(0);
    // The other variant holds nothing.
    expect((await call('delete', `/api/v1/products/variants/${p.variants[1].id}`, { token })).status).toBe(200);

    await move(token, held.id, 'cancel');
    expect((await call('delete', `/api/v1/products/${p.id}`, { token })).status).toBe(200);
  });

  it('a checkout racing the deletion never leaves an open order for a product that is gone', async () => {
    const token = await admin();
    for (let i = 0; i < 15; i++) {
      const p = await stockedProduct([{ stock: 5 }]);
      const user = await createUser();
      await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);
      const [buy, del] = await Promise.all([
        call('post', '/api/v1/orders', { token: user.token }).send(orderBody('BANK_TRANSFER')),
        call('delete', `/api/v1/products/${p.id}`, { token }),
      ]);
      expect([200, 409]).toContain(del.status);
      expect([201, 409, 422]).toContain(buy.status);
    }
    expect(await countRows('OrderItem', '"variantId" IS NULL')).toBe(0);
  });

  it('locks the product before its variants, like every other catalogue write', async () => {
    const p = await stockedProduct([{ stock: 5 }]);
    const token = await admin();
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM "Product" WHERE id = $1 FOR UPDATE', [p.id]);
      const deleting = call('delete', `/api/v1/products/${p.id}`, { token }).then((r) => r);
      expect(await isBlocked(deleting)).toBe(true);
      // A delete that had already taken the variant would deadlock here.
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE NOWAIT', [p.variants[0].id]);
      await other.query('COMMIT');
      expect((await deleting).status).toBe(200);
    } finally {
      await other.query('ROLLBACK'); // no-op after COMMIT; keeps a failed test from holding its locks
      other.release();
    }
  });
});

describe('payment status of a cancelled order', () => {
  const line = async () => [{ variantId: (await stockedProduct()).variants[0].id, quantity: 1 }];

  it('an unpaid transfer becomes EXPIRED, an unpaid COD order stays UNPAID', async () => {
    const token = await admin();
    const transfer = await order('BANK_TRANSFER', await line());
    expect((await move(token, transfer.id, 'cancel')).body.data).toMatchObject({ orderStatus: 'CANCELLED', paymentStatus: 'EXPIRED' });
    const cod = await order('COD', await line());
    expect((await move(token, cod.id, 'cancel')).body.data).toMatchObject({ orderStatus: 'CANCELLED', paymentStatus: 'UNPAID' });
  });

  it('a paid transfer waits for its refund, which is marked done exactly once', async () => {
    const token = await admin();
    const paid = await order('BANK_TRANSFER', await line());
    expect((await move(token, paid.id, 'refunded')).status).toBe(409); // nothing to refund yet
    await move(token, paid.id, 'confirm-payment');
    expect((await move(token, paid.id, 'refunded')).status).toBe(409); // paid, but not cancelled
    const cancelled = await move(token, paid.id, 'cancel');
    expect(cancelled.body.data).toMatchObject({ orderStatus: 'CANCELLED', paymentStatus: 'REFUND_PENDING' });
    expect(cancelled.body.data.paidAt).not.toBeNull();

    const { ok } = await runConcurrently(5, () => move(token, paid.id, 'refunded'));
    expect(ok.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await orderRow(paid.id)).toMatchObject({ orderStatus: 'CANCELLED', paymentStatus: 'REFUNDED' });
  });

  it('only the shop admin may mark a refund, and only for this storefront', async () => {
    const token = await admin();
    const paid = await order('BANK_TRANSFER', await line());
    await move(token, paid.id, 'confirm-payment');
    await move(token, paid.id, 'cancel');
    await createBrand('gomsu');
    expect((await move(paid.user.token, paid.id, 'refunded')).status).toBe(403);
    expect((await move(token, paid.id, 'refunded', 'gomsu')).status).toBe(404);
    expect((await orderRow(paid.id)).paymentStatus).toBe('REFUND_PENDING');
  });
});

describe('confirming and cancelling orders of several products', () => {
  it('takes the stock rows in the same order as checkout', async () => {
    const p = await stockedProduct([{ stock: 9 }, { stock: 9 }, { stock: 9 }]);
    const token = await admin();
    // Lines stored in the reverse of the order checkout locks them in.
    const placed = await order('BANK_TRANSFER', p.variants.map((v) => ({ variantId: v.id, quantity: 1 })));
    const sorted = p.variants.map((v) => v.id).sort((a, b) => (a < b ? -1 : 1));
    const items = await prisma.orderItem.findMany({ where: { orderId: placed.id } });
    await prisma.orderItem.deleteMany({ where: { orderId: placed.id } });
    for (const id of [...sorted].reverse()) {
      const { id: _old, ...item } = items.find((i) => i.variantId === id)!;
      await prisma.orderItem.create({ data: item });
    }

    const other = await pool.connect();
    try {
      // Holds the row that comes first: confirming must wait there before touching any other.
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE', [sorted[0]]);
      const confirming = move(token, placed.id, 'confirm-payment').then((r) => r);
      expect(await isBlocked(confirming)).toBe(true);
      await other.query('SELECT 1 FROM "ProductVariant" WHERE id = $1 FOR UPDATE NOWAIT', [sorted[2]]);
      await other.query('COMMIT');
      expect((await confirming).status).toBe(200);
    } finally {
      await other.query('ROLLBACK'); // no-op after COMMIT; keeps a failed test from holding its locks
      other.release();
    }
  });
});

describe('order codes', () => {
  it('tries another code when the first one is already taken', async () => {
    const p = await stockedProduct();
    const line = [{ variantId: p.variants[0].id, quantity: 1 }];
    const real = crypto.randomInt.bind(crypto) as (min: number, max: number) => number;
    const codes = [7, 7, 8];
    vi.spyOn(crypto, 'randomInt').mockImplementation(((min: number, max: number) => codes.shift() ?? real(min, max)) as typeof crypto.randomInt);

    const [a, b] = [await order('COD', line), await order('COD', line)];
    expect((await orderRow(a.id)).code).toMatch(/^NP-\d{6}-000007$/);
    expect((await orderRow(b.id)).code).toMatch(/^NP-\d{6}-000008$/);
    expect(await variantStock(p.variants[0].id)).toEqual({ stock: 8, reserved: 0 });
  });
});

describe('database conflicts', () => {
  it('a deadlock is answered 503 "try again", not 500', async () => {
    const p = await stockedProduct();
    const user = await createUser();
    await fillCart(user.id, [{ variantId: p.variants[0].id, quantity: 1 }]);
    for (const state of ['40P01', '40001', '57014']) {
      const res = await withTrigger('ProductVariant', 'UPDATE', `RAISE EXCEPTION 'conflict' USING ERRCODE = '${state}'`, () =>
        call('post', '/api/v1/orders', { token: user.token }).send(orderBody('COD')),
      );
      expect([state, res.status, res.body.error.code]).toEqual([state, 503, 'TRY_AGAIN']);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    }
    expect(await countRows('CartItem')).toBe(1);
  });
});

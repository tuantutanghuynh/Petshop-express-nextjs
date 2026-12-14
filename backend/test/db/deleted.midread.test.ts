import { describe, expect, it } from 'vitest';
import { countRows, pool } from './helpers/db';
import { createBrand, createProduct, createUser, fillCart, orderBody } from './helpers/factories';
import { call } from './helpers/http';

// Prisma reads a cart and its variants with separate statements. A product deleted exactly between
// the two left a line without its variant, and the customer got a 500 (seen once in CI, 2026-12-14).

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Starts `request`, lets it read the cart lines, deletes the product while it waits to read the
// variants, then lets it go on. The table lock is what holds it exactly there.
async function deleteMidway<T>(productId: string, request: () => Promise<T>): Promise<T> {
  const admin = await pool.connect();
  try {
    await admin.query('BEGIN');
    await admin.query('LOCK TABLE "ProductVariant" IN ACCESS EXCLUSIVE MODE');
    const running = request();
    await pause(400);
    await admin.query('DELETE FROM "ProductVariant" WHERE "productId" = $1', [productId]);
    await admin.query('DELETE FROM "Product" WHERE id = $1', [productId]);
    await admin.query('COMMIT');
    return await running;
  } finally {
    await admin.query('ROLLBACK').catch(() => undefined);
    admin.release();
  }
}

async function cartWithTwo() {
  const { child } = await createBrand();
  const gone = await createProduct(child.id, { variants: [{ stock: 5 }] });
  const kept = await createProduct(child.id, { variants: [{ stock: 5 }] });
  const user = await createUser();
  await fillCart(user.id, [gone, kept].map((p) => ({ variantId: p.variants[0].id, quantity: 1 })));
  return { gone, user };
}

describe('a product deleted while a customer is on it', () => {
  it('checkout is refused, and nothing is ordered without the customer knowing', async () => {
    const { gone, user } = await cartWithTwo();
    const res = await deleteMidway(gone.id, () => call('post', '/api/v1/orders', { token: user.token }).send(orderBody()).then((r) => r));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await countRows('Order')).toBe(0);
  });

  it('the cart page shows what is left', async () => {
    const { gone, user } = await cartWithTwo();
    const res = await deleteMidway(gone.id, () => call('get', '/api/v1/cart', { token: user.token }).then((r) => r));
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
  });
});

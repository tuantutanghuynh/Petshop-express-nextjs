import { act, createElement as h, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { CheckoutView } from '../components/checkout/CheckoutView';
import { cleanup, render, settle, submit, type } from './helpers/render';

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

const line = (over: object = {}) => ({
  id: 'l1', quantity: 2, unitPrice: 50000, lineTotal: 100000, available: 5, warnings: [] as string[],
  product: { id: 'p1', name: 'Pate mèo', slug: 'pate-meo', image: null },
  variant: { id: 'v1', sku: 'PATE-1', variantAttributes: {} },
  ...over,
});
const goodCart = { items: [line()], subtotal: 100000, hasIssues: false };
const soldOutCart = { items: [line({ available: 0, warnings: ['OUT_OF_STOCK'] })], subtotal: 100000, hasIssues: true };
const emptyCart = { items: [], subtotal: 0, hasIssues: false };

const json = (status: number, data: unknown, error: unknown = null) =>
  new Response(JSON.stringify({ data, meta: null, error }), { status });

let cart: unknown = goodCart;
let order: () => Response = () => json(500, null);
beforeEach(() => {
  cart = goodCart;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/orders' ? order() : json(200, cart))));
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// The provider stays mounted across pages (components/layout/StoreChrome.tsx); only the page changes.
let goTo: (page: 'checkout' | 'other') => Promise<void>;
let context: ReturnType<typeof useCart>;
function Site() {
  const [current, setCurrent] = useState('checkout');
  const cartContext = useCart();
  useEffect(() => {
    goTo = (page) => act(async () => setCurrent(page));
    context = cartContext;
  });
  return current === 'checkout' ? h(CheckoutView, { bank: null }) : null;
}
const open = async () => {
  const page = await render(h(CartProvider, null, h(Site)));
  await settle();
  return page;
};
const field = (page: HTMLElement, name: string) => page.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value;
async function fillAddress(page: HTMLElement) {
  await type(page, 'fullName', 'Khách Thử');
  await type(page, 'phone', '0901234567');
  await type(page, 'addressLine', '12 Lê Lợi, Phường 1');
  await type(page, 'city', 'TP.HCM');
}

function soldOutOnSubmit() {
  order = () => {
    cart = soldOutCart;
    return json(409, null, { code: 'OUT_OF_STOCK', message: 'Pate mèo đã hết hàng' });
  };
}

describe('CheckoutView', () => {
  it('keeps the typed address and blocks ordering when an item sells out', async () => {
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);

    expect(field(page, 'fullName')).toBe('Khách Thử');
    expect(field(page, 'addressLine')).toBe('12 Lê Lợi, Phường 1');
    expect(page.textContent).toContain('Pate mèo đã hết hàng');
    expect(page.querySelector('a[href="/gio-hang"]')).not.toBeNull();
    // Focus moves to the message: on a phone it is above the screen, next to a button that just went grey.
    expect(document.activeElement).toBe(page.querySelector('[role="alert"]')?.parentElement);
    const buttons = Array.from(page.querySelectorAll<HTMLButtonElement>('button[type="submit"]'));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });

  it('still has the address after the customer fixes the cart and comes back', async () => {
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);
    await goTo('other');

    cart = goodCart;
    await act(() => context.reload());
    await goTo('checkout');
    expect(field(page, 'fullName')).toBe('Khách Thử');
    expect(field(page, 'phone')).toBe('0901234567');
    expect(field(page, 'city')).toBe('TP.HCM');
  });

  it('forgets the address once the customer is signed out', async () => {
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);
    await goTo('other');
    cart = null;
    await act(() => context.logout());

    cart = goodCart; // the next person signs in on the same tab
    await act(() => context.reload());
    await goTo('checkout');
    expect(field(page, 'fullName')).toBe('');
  });

  it('opens the order without flashing an empty cart', async () => {
    order = () => {
      cart = emptyCart;
      return json(201, { code: 'DH123' });
    };
    const page = await open();
    await fillAddress(page);
    await submit(page);

    expect(nav.replace).toHaveBeenCalledWith('/tai-khoan/don-hang/DH123?moi=1');
    expect(page.textContent).not.toContain('Giỏ hàng đang trống');
    expect(page.textContent).toContain('Đặt hàng thành công');
  });

  it('opens the order even when the cart cannot be reloaded', async () => {
    const page = await open();
    await fillAddress(page);
    vi.stubGlobal('fetch', vi.fn((url: string) => (url === '/api/orders' ? Promise.resolve(json(201, { code: 'DH9' })) : new Promise(() => undefined))));
    await submit(page);
    expect(nav.replace).toHaveBeenCalledWith('/tai-khoan/don-hang/DH9?moi=1');
  });
});

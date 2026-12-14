import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountView } from '../components/account/AccountView';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { FrequentlyBought } from '../components/product/FrequentlyBought';
import type { RelatedProduct } from '../lib/types';
import { cleanup, render, settle } from './helpers/render';

// Requests the customer waits for (audit F-5): adding a bundle reads the cart once, after the last
// item, and the account page asks for the customer and the orders at the same time.

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/san-pham/hat' }));

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const answer = (status: number, data: unknown, code?: string) =>
  new Response(JSON.stringify({ data, meta: null, error: code ? { code } : null }), { status });

describe('adding a bundle', () => {
  const product = (id: string) => ({
    id, name: `Món ${id}`, slug: id, images: [],
    variants: [{ id: `v-${id}`, sku: id, price: 10_000, compareAtPrice: null, stockQuantity: 5, reservedQuantity: 0, variantAttributes: {}, imageUrl: null }],
  }) as unknown as RelatedProduct;

  function Badge() {
    const { cart } = useCart();
    return h('output', null, String(cart?.items.length ?? '-'));
  }

  // A server with a cart; `refuse` maps a variant to the error its add gets.
  function installServer(refuse: Record<string, { status: number; code: string }> = {}) {
    const calls: string[] = [];
    const items: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/auth/refresh') return answer(401, null, 'UNAUTHENTICATED');
      if (url !== '/api/cart/items') {
        calls.push('read');
        return answer(200, { items: [...items], subtotal: 0, hasIssues: false });
      }
      const { variantId } = JSON.parse(String(init.body)) as { variantId: string };
      calls.push(variantId);
      const no = refuse[variantId];
      if (no) return answer(no.status, null, no.code);
      items.push(variantId);
      return answer(201, {});
    }));
    return calls;
  }

  async function addAll() {
    const el = await render(h(CartProvider, null, h(Badge), h(FrequentlyBought, { main: product('a'), related: [product('b'), product('c')] })));
    await settle();
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Thêm'))?.click());
    await settle();
    return el;
  }

  it('reads the cart once, after the last item', async () => {
    const calls = installServer();
    const el = await addAll();
    expect(calls).toEqual(['read', 'v-a', 'v-b', 'v-c', 'read']);
    expect(el.querySelector('output')?.textContent).toBe('3');
    expect(el.textContent).toContain('Đã thêm 3 sản phẩm vào giỏ hàng.');
  });

  it('names the item that sold out and keeps the others', async () => {
    const calls = installServer({ 'v-b': { status: 409, code: 'PRODUCT_UNAVAILABLE' } });
    const el = await addAll();
    expect(calls).toEqual(['read', 'v-a', 'v-b', 'v-c', 'read']);
    expect(el.querySelector('output')?.textContent).toBe('2');
    expect(el.textContent).toContain('Đã thêm 2 sản phẩm. Chưa thêm được: Món b');
  });

  it('stops at an ended session and opens the login', async () => {
    const calls = installServer({ 'v-b': { status: 401, code: 'ACCESS_EXPIRED' } });
    await addAll();
    expect(calls).not.toContain('v-c');
    expect(nav.push).toHaveBeenCalledWith(`/dang-nhap?next=${encodeURIComponent('/san-pham/hat')}`);
  });
});

describe('the account page', () => {
  it('asks for the orders without waiting for the customer', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      urls.push(url);
      return new Promise<Response>(() => undefined);
    }));
    await render(h(CartProvider, null, h(AccountView)));
    expect(urls).toEqual(expect.arrayContaining(['/api/auth/me', '/api/orders?page=1']));
  });
});

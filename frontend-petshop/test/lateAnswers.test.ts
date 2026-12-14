import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { ReviewList } from '../components/reviews/ReviewList';
import { revalidateStorefront } from '../lib/adminRevalidate';
import { cleanup, render, settle } from './helpers/render';

// Answers that arrive in the wrong order, and a save right when the session expires (audit F-4.3, F-4.4).

const ok = (data: unknown, meta: unknown = null) => new Response(JSON.stringify({ data, meta, error: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const refused = (status: number, code: string) => new Response(JSON.stringify({ data: null, meta: null, error: { code } }), { status, headers: { 'Content-Type': 'application/json' } });

// fetch whose answers the test releases one by one, in any order.
function manualFetch() {
  const waiting: { url: string; answer: (r: Response) => Promise<void> }[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((resolve) => {
    waiting.push({ url, answer: async (r) => { await act(async () => resolve(r)); await settle(); } });
  })));
  return waiting;
}

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

describe('the cart', () => {
  function Probe() {
    const { cart, reload } = useCart();
    return createElement('button', { onClick: () => void reload() }, `items: ${cart?.items.length ?? '-'}`);
  }

  it('keeps the newest answer when an older one arrives last', async () => {
    const waiting = manualFetch();
    const el = await render(createElement(CartProvider, null, createElement(Probe)));
    await act(async () => el.querySelector('button')?.click());
    expect(waiting).toHaveLength(2);
    await waiting[1].answer(ok({ items: [1, 2] }));
    await waiting[0].answer(ok({ items: [] }));
    expect(el.textContent).toBe('items: 2');
  });
});

describe('review filters', () => {
  const review = (id: string, content: string) => ({ id, rating: 5, content, images: [], authorName: 'Lan', createdAt: '2026-12-01T00:00:00Z', adminReply: null, adminReplyAt: null });

  it('show the last filter chosen, whichever answer comes last', async () => {
    const waiting = manualFetch();
    const el = await render(createElement(ReviewList, { slug: 'hat', initial: [], initialTotal: 0, withImages: 0 } as never));
    const chip = (t: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === t);
    await act(async () => chip('5 sao')?.click());
    await act(async () => chip('1 sao')?.click());
    await waiting[1].answer(ok([review('a', 'một sao')], { total: 1 }));
    await waiting[0].answer(ok([review('b', 'năm sao')], { total: 1 }));
    expect(el.textContent).toContain('một sao');
    expect(el.textContent).not.toContain('năm sao');
  });
});

describe('refreshing the storefront after a save', () => {
  it.each([401, 403])('renews an expired session once and tries again (%i)', async (status) => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url === '/api/auth/refresh') return ok({ refreshed: true });
      return urls.length === 1 ? refused(status, 'UNAUTHENTICATED') : ok({});
    }));
    await revalidateStorefront(['blog']);
    expect(urls).toEqual(['/api/revalidate', '/api/auth/refresh', '/api/revalidate']);
  });

  it('gives up quietly when there is no session left', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => refused(401, 'UNAUTHENTICATED'));
    vi.stubGlobal('fetch', fetchMock);
    await revalidateStorefront(['blog']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

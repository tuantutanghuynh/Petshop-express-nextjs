import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductEditor } from '../components/admin/products/ProductEditor';
import { ReviewsManager } from '../components/admin/reviews/ReviewsManager';
import { cleanup, render, settle, submit, type } from './helpers/render';

// The admin screens send what the backend needs to save safely: the whole product form in one
// request (it is saved or refused as one), and the version of the review that was read.

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
const noParams = vi.hoisted(() => new URLSearchParams());
vi.mock('next/navigation', () => ({ useRouter: () => nav, useSearchParams: () => noParams }));

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type Sent = { method: string; path: string; body: unknown };
type Answer = { status?: number; data?: unknown; error?: { code: string; message: string; details: unknown } };

function installServer(answer: (method: string, path: string) => Answer | undefined) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = String(url).replace('/api/admin', '');
    if (method !== 'GET' && String(url).startsWith('/api/admin')) sent.push({ method, path, body: init?.body ? JSON.parse(init.body as string) : undefined });
    const a = answer(method, path) ?? { data: [] };
    return new Response(JSON.stringify({ data: a.data ?? null, meta: null, error: a.error ?? null }), { status: a.status ?? 200 });
  }));
  return sent;
}

const variant = (id: string, sku: string) => ({ id, sku, price: 50_000, compareAtPrice: null, stockQuantity: 5, reservedQuantity: 0, variantAttributes: {}, imageUrl: null });
const img = (id: string, position: number) => ({ id, url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`, altText: null, position });
const product = {
  id: 'p1', name: 'Hạt cũ', slug: 'hat-cu', brand: null, description: null, status: 'draft', categoryId: 'c1', attributes: {}, related: [],
  category: { id: 'c1', name: 'Hạt', slug: 'hat', attributes: [] }, variants: [variant('a', 'A'), variant('b', 'B')], images: [img('i1', 0), img('i2', 1)],
};

async function press(page: HTMLElement, label: string) {
  const button = [...page.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await settle();
}

describe('ProductEditor', () => {
  it('saves fields, a changed variant and a new one in a single request', async () => {
    const sent = installServer((method, path) => (path.startsWith('/products') ? { data: product } : undefined));
    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();
    await type(page, 'name', 'Hạt mới');
    const priceB = page.querySelector<HTMLInputElement>('#f-variants-1-price')!;
    await type(page, priceB.name, '60.000');
    await press(page, '+ Thêm biến thể');
    await type(page, page.querySelector<HTMLInputElement>('#f-variants-2-sku')!.name, 'C');
    await type(page, page.querySelector<HTMLInputElement>('#f-variants-2-price')!.name, '40000');
    await submit(page);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'PATCH', path: '/products/p1/with-variants',
      body: { name: 'Hạt mới', variants: [{ id: 'a' }, { id: 'b', price: 60_000 }, { sku: 'C', price: 40_000, stockQuantity: 0 }] },
    });
    expect((sent[0].body as { variants: object[] }).variants[0]).toEqual({ id: 'a' }); // untouched: nothing to overwrite
    expect(page.textContent).toContain('Đã lưu thay đổi.');
  });

  it('shows a refused variant on its own row and keeps what was typed', async () => {
    installServer((method, path) => {
      if (method === 'PATCH') return { status: 422, error: { code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ', details: [{ type: 'field', path: 'variants[1].price', msg: 'Giá không hợp lệ', location: 'body' }] } };
      return path.startsWith('/products') ? { data: product } : undefined;
    });
    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();
    await type(page, 'name', 'Hạt mới');
    await submit(page);
    expect(document.activeElement?.id).toBe('f-variants-1-price');
    expect(page.querySelector<HTMLInputElement>('[name="name"]')?.value).toBe('Hạt mới');
  });

  it('saves the photo order in a single request', async () => {
    const sent = installServer((_method, path) => (path.startsWith('/products') ? { data: product } : undefined));
    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();
    await press(page, 'Đưa ảnh ra sau');
    expect(sent).toEqual([{ method: 'PUT', path: '/products/p1/images/order', body: { ids: ['i2', 'i1'] } }]);
  });
});

describe('ReviewsManager', () => {
  it('approves the version of the review that is on the screen', async () => {
    const review = {
      id: 'r1', rating: 5, content: 'Tốt', images: [], status: 'PENDING', adminReply: null, adminReplyAt: null, approvedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T03:04:05.678Z',
      product: { id: 'p1', name: 'Hạt', slug: 'hat' }, user: { id: 'u1', fullName: 'Mai', email: 'mai@example.com' },
    };
    const sent = installServer((_method, path) => (path.startsWith('/reviews/admin?') ? { data: [review] } : { data: review }));
    const page = await render(h(ReviewsManager));
    await settle();
    await press(page, 'Duyệt');
    expect(sent).toEqual([{ method: 'POST', path: '/reviews/admin/r1/approve', body: { updatedAt: review.updatedAt } }]);
  });
});

import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewForm } from '../components/reviews/ReviewForm';
import { shrinkImage } from '../lib/imageShrink';
import { REVIEW_LIMITS } from '../lib/reviews';
import type { OwnReview } from '../lib/types';
import { cleanup, render, settle } from './helpers/render';

vi.mock('../lib/imageShrink', () => ({ shrinkImage: vi.fn(async (file: File) => file) }));

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const url = (n: number) => `https://res.cloudinary.com/demo/image/upload/${n}.jpg`;
const existing = { id: 'r1', rating: 5, content: 'Bé nhà mình rất thích', images: [url(1), url(2)] } as OwnReview;

async function pick(page: HTMLElement, file: File) {
  const input = page.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
}

describe('ReviewForm photos', () => {
  it('shrinks a big phone photo instead of refusing it', async () => {
    const small = new File(['nho'], 'a.jpg', { type: 'image/jpeg' });
    vi.mocked(shrinkImage).mockResolvedValueOnce(small);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { url: url(3) }, meta: null, error: null }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const page = await render(h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }));

    const big = new File([new Uint8Array(REVIEW_LIMITS.imageBytes + 1)], 'a.jpg', { type: 'image/jpeg' });
    await pick(page, big);

    expect(shrinkImage).toHaveBeenCalledWith(big, REVIEW_LIMITS.imageBytes);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(((init.body as FormData).get('image') as File).size).toBe(small.size);
  });

  it('refuses a photo that is still too big after shrinking, without sending it', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const page = await render(h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }));
    await pick(page, new File([new Uint8Array(REVIEW_LIMITS.imageBytes + 1)], 'a.jpg', { type: 'image/jpeg' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(page.textContent).toContain('Ảnh quá lớn');
  });

  it('does not bring back a photo removed while another one was uploading', async () => {
    let finish: (r: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const page = await render(h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }));
    await pick(page, new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
    await act(async () => { page.querySelector<HTMLButtonElement>('[aria-label="Bỏ ảnh 1"]')!.click(); });
    await act(async () => { finish(new Response(JSON.stringify({ data: { url: url(3) }, meta: null, error: null }), { status: 201 })); });
    await settle();
    const shown = Array.from(page.querySelectorAll('li img')).map((i) => decodeURIComponent(i.getAttribute('src') ?? ''));
    expect(shown).toHaveLength(2);
    expect(shown.some((s) => s.includes('/1.jpg'))).toBe(false);
  });

  it('stays under what a Vercel function accepts', () => {
    expect(REVIEW_LIMITS.imageBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
});

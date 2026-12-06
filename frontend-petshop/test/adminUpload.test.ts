import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadAdminImage } from '../lib/adminUpload';
import { ADMIN_UPLOAD_MAX_BYTES } from '../lib/bff/adminPaths';
import { SHRINK_MAX_EDGE, fitWithin, shrinkImage } from '../lib/imageShrink';

afterEach(() => vi.unstubAllGlobals());

describe('fitWithin', () => {
  it('scales the long edge down to the limit and keeps the proportions', () => {
    expect(fitWithin(4000, 3000, SHRINK_MAX_EDGE)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 6000, SHRINK_MAX_EDGE)).toEqual({ width: 1000, height: 2000 });
  });

  it('never enlarges a small image', () => {
    expect(fitWithin(800, 600, SHRINK_MAX_EDGE)).toEqual({ width: 800, height: 600 });
  });

  it('keeps at least one pixel on a very thin image', () => {
    expect(fitWithin(10000, 1, SHRINK_MAX_EDGE)).toEqual({ width: 2000, height: 1 });
  });
});

describe('shrinkImage', () => {
  it('returns the file untouched when the browser cannot decode images (jsdom here)', async () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES)).toBe(file);
  });

  it('leaves types it does not handle alone', async () => {
    const file = new File(['x'], 'a.gif', { type: 'image/gif' });
    expect(await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES)).toBe(file);
  });
});

describe('uploadAdminImage', () => {
  it('refuses a file still over the relay limit without sending anything', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const big = new File([new Uint8Array(ADMIN_UPLOAD_MAX_BYTES + 1)], 'big.jpg', { type: 'image/jpeg' });

    const res = await uploadAdminImage(big);

    expect(res.error?.code).toBe('FILE_TOO_LARGE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the image to the admin relay as multipart', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { url: 'https://res.cloudinary.com/x.jpg' }, meta: null, error: null }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await uploadAdminImage(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));

    expect(res.data?.url).toBe('https://res.cloudinary.com/x.jpg');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/admin/uploads/image');
    expect(init.method).toBe('POST');
    expect((init.body as FormData).get('image')).toBeInstanceOf(File);
  });
});

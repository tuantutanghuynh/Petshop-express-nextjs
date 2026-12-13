import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shrinkImage } from '../lib/imageShrink';

// jsdom cannot decode or draw images, so the canvas is faked: `alpha` is the opacity its pixels
// report and `sizes` how big each encoding comes out. Real encoding is checked in a browser.
let alpha = 255;
let sizes: Record<string, number> = {};
let encodedAs: string[] = [];
let webpSupported = true;
const MB = 1024 * 1024;

beforeEach(() => {
  alpha = 255;
  sizes = { 'image/png': 2 * MB, 'image/jpeg': MB, 'image/webp': MB };
  encodedAs = [];
  webpSupported = true;
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 3000, height: 3000, close: () => undefined })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: () => undefined,
    getImageData: (_x: number, _y: number, w: number, rows: number) => {
      const data = new Uint8ClampedArray(w * rows * 4).fill(255);
      data[3] = alpha;
      return { data };
    },
  })) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type = 'image/png') => {
    const real = type === 'image/webp' && !webpSupported ? 'image/png' : type; // Safari falls back to PNG
    encodedAs.push(real);
    done({ size: sizes[real], type: real } as Blob);
  });
  // The fake blob has no bytes; File only needs to carry its size and type here.
  vi.stubGlobal('File', class { name: string; type: string; size: number;
    constructor(parts: { size: number }[], name: string, o: { type: string }) { this.name = name; this.type = o.type; this.size = parts[0].size; } });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const photo = (type: string, size = 6 * MB) => ({ name: `a.${type.split('/')[1]}`, type, size, lastModified: 0 }) as File;

describe('shrinkImage keeps transparency', () => {
  it('never turns a see-through WebP into a JPEG (it would get a black background)', async () => {
    alpha = 0;
    const out = await shrinkImage(photo('image/webp'), 4 * MB);
    expect([out.type, out.name]).toEqual(['image/webp', 'a.webp']);
    expect(encodedAs).not.toContain('image/jpeg');
  });

  it('names the file after what the browser really produced', async () => {
    alpha = 0;
    webpSupported = false;
    const out = await shrinkImage(photo('image/webp'), 4 * MB);
    expect([out.type, out.name]).toEqual(['image/png', 'a.png']);
  });

  it('does not flatten a see-through PNG that is still too big', async () => {
    alpha = 100;
    sizes['image/png'] = 5 * MB;
    expect((await shrinkImage(photo('image/png'), 4 * MB)).type).toBe('image/webp');
    expect(encodedAs).not.toContain('image/jpeg');
  });

  it('still uses JPEG for photos without transparency', async () => {
    expect((await shrinkImage(photo('image/webp'), 4 * MB)).type).toBe('image/jpeg');
    expect((await shrinkImage(photo('image/jpeg'), 4 * MB)).type).toBe('image/jpeg');
    sizes['image/png'] = 5 * MB;
    expect((await shrinkImage(photo('image/png'), 4 * MB)).type).toBe('image/jpeg');
  });
});

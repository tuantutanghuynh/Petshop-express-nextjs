// Shrinks a photo in the browser before an upload (admin images and review photos, ADR-029). Uploads travel through the
// Next relay, and Vercel functions refuse request bodies above about 4.5MB — a phone photo is often
// bigger. A 2000px long edge is still sharper than any slot the site shows an image in, and the
// smaller file also uploads faster on a phone connection.

export const SHRINK_MAX_EDGE = 2000;
// Below this size a photo that already fits is sent untouched: re-encoding would only lose quality.
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;
const JPEG_QUALITY = 0.85;
const SHRINKABLE = ['image/jpeg', 'image/png', 'image/webp'];

// The size that fits inside a maxEdge × maxEdge box, keeping the proportions; never enlarges.
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY));
}

const EXTENSION: Record<string, string> = { 'image/png': '.png', 'image/webp': '.webp' };

function renamed(name: string, type: string): string {
  return `${name.replace(/\.[^.]+$/, '') || 'image'}${EXTENSION[type] ?? '.jpg'}`;
}

// Any pixel that is not fully opaque. JPEG has no transparency: a cut-out encoded as JPEG comes out
// on a black background. Read in strips so a large photo does not need one huge buffer.
function hasTransparency(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  const STRIP = 256;
  for (let y = 0; y < height; y += STRIP) {
    const { data } = context.getImageData(0, y, width, Math.min(STRIP, height - y));
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  }
  return false;
}

// The file to upload: a smaller copy when shrinking helps, otherwise the original. Anything the
// browser cannot decode or encode is returned as is — the size check after this still applies.
export async function shrinkImage(file: File, maxBytes: number): Promise<File> {
  if (!SHRINKABLE.includes(file.type) || typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file); // applies the EXIF orientation of phone photos
  } catch {
    return file;
  }
  const size = fitWithin(bitmap.width, bitmap.height, SHRINK_MAX_EDGE);
  if (size.width === bitmap.width && size.height === bitmap.height && file.size <= SHRINK_ABOVE_BYTES) {
    bitmap.close();
    return file;
  }

  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return file;
  }
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();

  // JPEG is the smallest for photos, but only when nothing is see-through. A PNG stays a PNG (sharp
  // logos, screenshots) unless it is still over the limit.
  const compact = file.type !== 'image/jpeg' && hasTransparency(context, size.width, size.height) ? 'image/webp' : 'image/jpeg';
  let blob = await encode(canvas, file.type === 'image/png' ? 'image/png' : compact);
  if (file.type === 'image/png' && blob && blob.size > maxBytes) blob = await encode(canvas, compact);
  if (!blob || blob.size >= file.size) return file;
  // blob.type, not the type asked for: Safari cannot write WebP and answers with a PNG.
  return new File([blob], renamed(file.name, blob.type), { type: blob.type, lastModified: file.lastModified });
}

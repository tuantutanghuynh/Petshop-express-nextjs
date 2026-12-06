// Shrinks a photo in the browser before an admin upload (ADR-029). Uploads now travel through the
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

function renamed(name: string, type: string): string {
  return `${name.replace(/\.[^.]+$/, '') || 'image'}${type === 'image/png' ? '.png' : '.jpg'}`;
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

  // PNG keeps transparency (logos, cut-outs); a PNG photo still over the limit goes out as JPEG.
  let type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  let blob = await encode(canvas, type);
  if (type === 'image/png' && blob && blob.size > maxBytes) {
    type = 'image/jpeg';
    blob = await encode(canvas, type);
  }
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], renamed(file.name, type), { type, lastModified: file.lastModified });
}

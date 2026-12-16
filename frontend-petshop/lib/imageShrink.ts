// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Thu nhỏ và nén ảnh ngay trên trình duyệt trước khi upload (ảnh quản trị và ảnh đánh giá, theo ADR-029).
// File tải lên đi qua Next relay mà Vercel function giới hạn request khoảng 4.5MB (ảnh điện thoại thường lớn hơn);
// cạnh dài 2000px vẫn đủ sắc nét cho mọi vị trí hiển thị và giúp tải lên nhanh hơn trên mạng di động.

export const SHRINK_MAX_EDGE = 2000;

// Dưới ngưỡng dung lượng này và đã đúng kích thước thì giữ nguyên ảnh gốc để tránh nén lại gây giảm chất lượng.
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;
const JPEG_QUALITY = 0.85;
const SHRINKABLE = ['image/jpeg', 'image/png', 'image/webp'];

// Tính kích thước mới nằm gọn trong khung maxEdge × maxEdge, giữ đúng tỷ lệ và không bao giờ phóng to ảnh.
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));

  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Xuất nội dung canvas thành Blob theo định dạng đích với mức chất lượng JPEG_QUALITY.
function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY));
}

const EXTENSION: Record<string, string> = {
  'image/png': '.png',
  'image/webp': '.webp',
};

// Đổi đuôi file tương ứng với MIME type sau khi nén lại ảnh.
function renamed(name: string, type: string): string {
  return `${name.replace(/\.[^.]+$/, '') || 'image'}${EXTENSION[type] ?? '.jpg'}`;
}

// Kiểm tra ảnh có pixel trong suốt (alpha < 255) hay không để tránh nền bị đen khi nén sang JPEG.
// Đọc theo từng dải 256px để ảnh lớn không cần cấp phát một buffer khổng lồ cùng lúc.
function hasTransparency(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  const STRIP = 256;

  for (let y = 0; y < height; y += STRIP) {
    const { data } = context.getImageData(0, y, width, Math.min(STRIP, height - y));

    for (let i = 3; i < data.length; i += 4)
      if (data[i] < 255) {
        return true;
      }
  }

  return false;
}

// Trả về bản ảnh đã thu nhỏ nếu giúp giảm dung lượng, ngược lại giữ nguyên file gốc.
// Nếu trình duyệt không giải mã hoặc mã hoá được thì trả nguyên file gốc để bước kiểm tra dung lượng phía sau xử lý.
export async function shrinkImage(file: File, maxBytes: number): Promise<File> {
  if (
    !SHRINKABLE.includes(file.type) ||
    typeof createImageBitmap !== 'function' ||
    typeof document === 'undefined'
  ) {
    return file;
  }

  let bitmap: ImageBitmap;

  try {
    // createImageBitmap tự áp dụng hướng xoay EXIF của ảnh chụp từ điện thoại.
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }

  const size = fitWithin(bitmap.width, bitmap.height, SHRINK_MAX_EDGE);

  // Ảnh đã nằm trong kích thước chuẩn và nhẹ hơn ngưỡng thì không cần nén lại.
  if (
    size.width === bitmap.width &&
    size.height === bitmap.height &&
    file.size <= SHRINK_ABOVE_BYTES
  ) {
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

  // Chọn JPEG cho ảnh thường vì nhẹ nhất, nhưng dùng WebP nếu ảnh có vùng trong suốt.
  // Ảnh PNG được ưu tiên giữ nguyên PNG (để logo/ảnh chụp màn hình sắc nét) trừ khi vẫn vượt maxBytes.
  const compact =
    file.type !== 'image/jpeg' && hasTransparency(context, size.width, size.height)
      ? 'image/webp'
      : 'image/jpeg';

  let blob = await encode(canvas, file.type === 'image/png' ? 'image/png' : compact);

  if (file.type === 'image/png' && blob && blob.size > maxBytes) {
    blob = await encode(canvas, compact);
  }

  if (!blob || blob.size >= file.size) {
    return file;
  }

  // Dùng blob.type thực tế thay vì định dạng yêu cầu vì Safari không hỗ trợ xuất WebP và sẽ trả về PNG.
  return new File([blob], renamed(file.name, blob.type), {
    type: blob.type,
    lastModified: file.lastModified,
  });
}

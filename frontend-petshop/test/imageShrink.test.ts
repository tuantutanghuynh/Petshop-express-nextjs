// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho hàm `shrinkImage` (nén và thu nhỏ ảnh phía trình duyệt trước khi tải lên).
 *
 * Mục đích:
 * - Đảm bảo ảnh có nền trong suốt (kênh alpha < 255) như WebP hoặc PNG không bao giờ bị chuyển
 *   sang JPEG, vì JPEG không hỗ trợ độ trong suốt và sẽ làm nền biến thành màu đen.
 * - Đảm bảo tên file và MIME type đầu ra khớp với định dạng thực tế mà trình duyệt xuất ra
 *   (ví dụ: Safari không hỗ trợ mã hóa WebP sẽ tự rơi về PNG).
 * - Đảm bảo ảnh không trong suốt vẫn được chuyển sang JPEG để tối ưu dung lượng.
 *
 * Lưu ý kỹ thuật: Môi trường test jsdom không thể giải mã hay vẽ ảnh thật lên Canvas, nên bộ test
 * giả lập (mock) `createImageBitmap`, Canvas 2D context, `toBlob` và lớp `File`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shrinkImage } from '../lib/imageShrink';

// Giá trị kênh alpha (0..255) mà pixel giả lập của canvas sẽ trả về (< 255 nghĩa là ảnh có nền trong suốt).
let alpha = 255;

// Bảng dung lượng giả lập (tính bằng byte) cho từng định dạng MIME khi gọi canvas.toBlob.
let sizes: Record<string, number> = {};

// Ghi lại danh sách các định dạng thực tế đã được mã hóa trong quá trình chạy shrinkImage.
let encodedAs: string[] = [];

// Cờ mô phỏng trình duyệt có hỗ trợ mã hóa WebP hay không (false mô phỏng hành vi rơi về PNG của Safari).
let webpSupported = true;

const MB = 1024 * 1024;

// Trước mỗi test: đặt lại trạng thái mặc định và giả lập các API trình duyệt cần thiết cho việc nén ảnh.
beforeEach(() => {
  alpha = 255;
  sizes = {
    'image/png': 2 * MB,
    'image/jpeg': MB,
    'image/webp': MB,
  };
  encodedAs = [];
  webpSupported = true;

  // Giả lập giải mã ảnh đầu vào thành bitmap kích thước lớn 3000x3000 để buộc hàm phải thu nhỏ.
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({
      width: 3000,
      height: 3000,
      close: () => undefined,
    })),
  );

  // Giả lập context 2D của canvas: bỏ qua thao tác vẽ và trả về mảng pixel có byte alpha đầu tiên bằng `alpha`.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ({
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, w: number, rows: number) => {
        const data = new Uint8ClampedArray(w * rows * 4).fill(255);
        data[3] = alpha;
        return { data };
      },
    })) as never,
  );

  // Giả lập canvas.toBlob: nếu trình duyệt không hỗ trợ WebP thì tự chuyển sang PNG giống Safari,
  // sau đó ghi nhận định dạng thực tế vào `encodedAs` và trả về Blob giả có dung lượng cấu hình sẵn.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (done, type = 'image/png') => {
      const real = type === 'image/webp' && !webpSupported ? 'image/png' : type;
      encodedAs.push(real);
      done({ size: sizes[real], type: real } as Blob);
    },
  );

  // Blob giả không chứa dữ liệu byte thật, nên lớp File giả chỉ cần lưu tên, loại MIME và dung lượng.
  vi.stubGlobal(
    'File',
    class {
      name: string;
      type: string;
      size: number;

      constructor(parts: { size: number }[], name: string, o: { type: string }) {
        this.name = name;
        this.type = o.type;
        this.size = parts[0].size;
      }
    },
  );
});

// Sau mỗi test: khôi phục toàn bộ spy và global đã giả lập để không ảnh hưởng sang test khác.
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Hàm tiện ích tạo nhanh đối tượng File ảnh giả với MIME type và dung lượng (mặc định 6 MB > ngưỡng 4 MB).
const photo = (type: string, size = 6 * MB) =>
  ({
    name: `a.${type.split('/')[1]}`,
    type,
    size,
    lastModified: 0,
  }) as File;

// Nhóm kiểm thử: đảm bảo `shrinkImage` bảo toàn độ trong suốt khi nén ảnh và chọn đúng định dạng đầu ra.
describe('shrinkImage keeps transparency', () => {
  // Đầu vào: ảnh WebP có nền trong suốt (alpha = 0) dung lượng 6 MB, giới hạn 4 MB.
  // Hành động: gọi `shrinkImage`.
  // Kết quả mong đợi: giữ nguyên định dạng WebP (a.webp) và tuyệt đối không thử mã hóa sang JPEG.
  it('never turns a see-through WebP into a JPEG (it would get a black background)', async () => {
    alpha = 0;

    const out = await shrinkImage(photo('image/webp'), 4 * MB);

    expect([out.type, out.name]).toEqual(['image/webp', 'a.webp']);
    expect(encodedAs).not.toContain('image/jpeg');
  });

  // Đầu vào: ảnh WebP trong suốt trên trình duyệt không hỗ trợ xuất WebP (`webpSupported = false`).
  // Hành động: gọi `shrinkImage` (canvas.toBlob sẽ tự rơi về PNG).
  // Kết quả mong đợi: file đầu ra có type `image/png` và tên đổi thành `a.png` khớp định dạng thực tế.
  it('names the file after what the browser really produced', async () => {
    alpha = 0;
    webpSupported = false;

    const out = await shrinkImage(photo('image/webp'), 4 * MB);

    expect([out.type, out.name]).toEqual(['image/png', 'a.png']);
  });

  // Đầu vào: ảnh PNG bán trong suốt (alpha = 100) mà sau khi nén lại dưới dạng PNG vẫn vượt 4 MB (5 MB).
  // Hành động: gọi `shrinkImage`.
  // Kết quả mong đợi: chuyển sang định dạng WebP (có hỗ trợ trong suốt và nhẹ hơn), không ép sang JPEG.
  it('does not flatten a see-through PNG that is still too big', async () => {
    alpha = 100;
    sizes['image/png'] = 5 * MB;

    expect((await shrinkImage(photo('image/png'), 4 * MB)).type).toBe('image/webp');
    expect(encodedAs).not.toContain('image/jpeg');
  });

  // Đầu vào: ảnh không có độ trong suốt (alpha mặc định = 255) thuộc các định dạng WebP, JPEG và PNG quá khổ.
  // Hành động: gọi `shrinkImage` lần lượt cho từng loại ảnh.
  // Kết quả mong đợi: cả ba trường hợp đều được chuyển sang `image/jpeg` để đạt dung lượng nhỏ nhất.
  it('still uses JPEG for photos without transparency', async () => {
    expect((await shrinkImage(photo('image/webp'), 4 * MB)).type).toBe('image/jpeg');
    expect((await shrinkImage(photo('image/jpeg'), 4 * MB)).type).toBe('image/jpeg');

    sizes['image/png'] = 5 * MB;
    expect((await shrinkImage(photo('image/png'), 4 * MB)).type).toBe('image/jpeg');
  });
});

// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho luồng nén ảnh và tải ảnh lên từ trang Admin (`imageShrink` & `uploadAdminImage`).
 *
 * Kiểm tra:
 * 1. `fitWithin`: Thu nhỏ kích thước ảnh theo cạnh dài nhất nhưng vẫn giữ đúng tỉ lệ khung hình.
 * 2. `shrinkImage`: Xử lý an toàn khi môi trường không decode được ảnh (jsdom) hoặc gặp định dạng
 *    không hỗ trợ nén (như GIF).
 * 3. `uploadAdminImage`: Chặn file vượt quá giới hạn dung lượng ngay ở client (không gọi mạng)
 *    và gửi đúng request `multipart/form-data` tới endpoint relay của BFF admin khi hợp lệ.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadAdminImage } from '../lib/adminUpload';
import { ADMIN_UPLOAD_MAX_BYTES } from '../lib/bff/adminPaths';
import { SHRINK_MAX_EDGE, fitWithin, shrinkImage } from '../lib/imageShrink';

// Khôi phục lại các hàm global (như fetch) đã stub sau mỗi test.
afterEach(() => vi.unstubAllGlobals());

// Nhóm test thuật toán tính kích thước đích khi thu nhỏ ảnh (`fitWithin`).
describe('fitWithin', () => {
  // Bối cảnh: Ảnh ngang 4000x3000 và ảnh dọc 3000x6000 lớn hơn `SHRINK_MAX_EDGE` (2000px)
  // → Gọi `fitWithin`
  // → Mong đợi: Cạnh dài nhất được thu về đúng 2000px và cạnh còn lại co theo đúng tỉ lệ gốc.
  it('scales the long edge down to the limit and keeps the proportions', () => {
    expect(fitWithin(4000, 3000, SHRINK_MAX_EDGE)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 6000, SHRINK_MAX_EDGE)).toEqual({ width: 1000, height: 2000 });
  });

  // Bối cảnh: Ảnh nhỏ hơn giới hạn (`800x600`)
  // → Gọi `fitWithin`
  // → Mong đợi: Giữ nguyên kích thước gốc, tuyệt đối không phóng to làm mờ ảnh.
  it('never enlarges a small image', () => {
    expect(fitWithin(800, 600, SHRINK_MAX_EDGE)).toEqual({ width: 800, height: 600 });
  });

  // Bối cảnh: Ảnh siêu mỏng (`10000x1`) có chiều cao rất nhỏ so với chiều rộng
  // → Gọi `fitWithin`
  // → Mong đợi: Chiều cao sau khi thu nhỏ vẫn tối thiểu là 1px (không bị làm tròn thành 0px).
  it('keeps at least one pixel on a very thin image', () => {
    expect(fitWithin(10000, 1, SHRINK_MAX_EDGE)).toEqual({ width: 2000, height: 1 });
  });
});

// Nhóm test hàm nén ảnh phía trình duyệt (`shrinkImage`).
describe('shrinkImage', () => {
  // Bối cảnh: Chạy trong môi trường jsdom không có bộ giải mã ảnh thực tế của trình duyệt
  // → Gọi `shrinkImage` với file JPEG
  // → Mong đợi: Không throw lỗi mà trả lại nguyên file gốc (fallback an toàn).
  it('returns the file untouched when the browser cannot decode images (jsdom here)', async () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES)).toBe(file);
  });

  // Bối cảnh: File định dạng GIF (không thuộc nhóm nén canvas để tránh mất ảnh động)
  // → Gọi `shrinkImage`
  // → Mong đợi: Bỏ qua nén và trả lại nguyên file ban đầu.
  it('leaves types it does not handle alone', async () => {
    const file = new File(['x'], 'a.gif', { type: 'image/gif' });
    expect(await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES)).toBe(file);
  });
});

// Nhóm test hàm upload ảnh lên endpoint trung gian của admin (`uploadAdminImage`).
describe('uploadAdminImage', () => {
  // Bối cảnh: File có dung lượng lớn hơn `ADMIN_UPLOAD_MAX_BYTES` đúng 1 byte (sau khi nén vẫn quá cỡ)
  // → Gọi `uploadAdminImage`
  // → Mong đợi: Trả về mã lỗi `FILE_TOO_LARGE` ngay tại client và không gọi `fetch`.
  it('refuses a file still over the relay limit without sending anything', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const big = new File([new Uint8Array(ADMIN_UPLOAD_MAX_BYTES + 1)], 'big.jpg', {
      type: 'image/jpeg',
    });

    const res = await uploadAdminImage(big);

    expect(res.error?.code).toBe('FILE_TOO_LARGE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Bối cảnh: File JPEG hợp lệ và server trả về HTTP 201 kèm URL ảnh trên Cloudinary
  // → Gọi `uploadAdminImage`
  // → Mong đợi: Gửi POST tới `/api/admin/uploads/image` với body là `FormData` chứa field `image`,
  //   và trả về đúng URL ảnh từ phản hồi.
  it('posts the image to the admin relay as multipart', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: { url: 'https://res.cloudinary.com/x.jpg' },
            meta: null,
            error: null,
          }),
          { status: 201 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await uploadAdminImage(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));

    expect(res.data?.url).toBe('https://res.cloudinary.com/x.jpg');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/admin/uploads/image');
    expect(init.method).toBe('POST');
    expect((init.body as FormData).get('image')).toBeInstanceOf(File);
  });
});

// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra luồng chọn và tải ảnh đính kèm trong biểu mẫu đánh giá (`ReviewForm`).
 *
 * Mục tiêu kiểm thử:
 * - Tự động nén ảnh lớn (ví dụ ảnh chụp từ điện thoại) thay vì từ chối ngay.
 * - Từ chối tải lên và báo lỗi nếu sau khi nén ảnh vẫn vượt quá giới hạn dung lượng.
 * - Xử lý đúng điều kiện tranh chấp (race condition): không làm "sống lại" ảnh đã bị xoá
 *   trong lúc một ảnh khác đang tải lên.
 * - Đảm bảo giới hạn dung lượng ảnh nằm trong ngưỡng thân request mà Vercel Function chấp nhận.
 */

import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewForm } from '../components/reviews/ReviewForm';
import { shrinkImage } from '../lib/imageShrink';
import { REVIEW_LIMITS } from '../lib/reviews';
import type { OwnReview } from '../lib/types';
import { cleanup, render, settle } from './helpers/render';

// Giả lập hàm nén ảnh: mặc định trả về nguyên file gốc để từng test tự quyết định kịch bản nén
vi.mock('../lib/imageShrink', () => ({
  shrinkImage: vi.fn(async (file: File) => file),
}));

// Dọn dẹp DOM, khôi phục các biến toàn cục (như fetch) và xoá lịch sử mock sau mỗi test
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Helper tạo URL ảnh Cloudinary mẫu theo số thứ tự
const url = (n: number) => `https://res.cloudinary.com/demo/image/upload/${n}.jpg`;

// Dữ liệu đánh giá có sẵn của người dùng (đang có sẵn 2 ảnh) dùng chung cho các test
const existing = {
  id: 'r1',
  rating: 5,
  content: 'Bé nhà mình rất thích',
  images: [url(1), url(2)],
} as OwnReview;

// Helper mô phỏng hành động người dùng chọn 1 file từ thẻ <input type="file">
async function pick(page: HTMLElement, file: File) {
  const input = page.querySelector<HTMLInputElement>('input[type="file"]')!;
  // Gán danh sách file vào thuộc tính `files` của input (thuộc tính này vốn chỉ đọc trên DOM)
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

// Nhóm test kiểm tra toàn bộ hành vi tải lên, nén, giới hạn kích thước và xoá ảnh của ReviewForm
describe('ReviewForm photos', () => {
  // Đầu vào: ảnh vượt quá REVIEW_LIMITS.imageBytes và shrinkImage nén thành file nhỏ
  // Hành động: người dùng chọn ảnh lớn trong ReviewForm
  // Kết quả: shrinkImage được gọi đúng giới hạn và fetch gửi lên file đã nén thay vì file gốc
  it('shrinks a big phone photo instead of refusing it', async () => {
    // Chuẩn bị dữ liệu và mock: giả lập ảnh sau khi nén chỉ còn dung lượng nhỏ
    const small = new File(['nho'], 'a.jpg', { type: 'image/jpeg' });
    vi.mocked(shrinkImage).mockResolvedValueOnce(small);

    // Mock API upload trả về 201 cùng URL ảnh mới
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { url: url(3) }, meta: null, error: null }), {
          status: 201,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    // Render form với đánh giá đã có sẵn
    const page = await render(
      h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }),
    );

    // Chọn một ảnh lớn hơn giới hạn 1 byte
    const big = new File([new Uint8Array(REVIEW_LIMITS.imageBytes + 1)], 'a.jpg', {
      type: 'image/jpeg',
    });
    await pick(page, big);

    // Kiểm tra hàm nén đã được gọi và FormData gửi lên đúng kích thước ảnh đã nén
    expect(shrinkImage).toHaveBeenCalledWith(big, REVIEW_LIMITS.imageBytes);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(((init.body as FormData).get('image') as File).size).toBe(small.size);
  });

  // Đầu vào: ảnh lớn hơn giới hạn và shrinkImage không thể nén nhỏ hơn (mock mặc định trả lại file gốc)
  // Hành động: người dùng chọn ảnh quá lớn đó
  // Kết quả: không gửi request upload (fetch không được gọi) và hiển thị thông báo "Ảnh quá lớn"
  it('refuses a photo that is still too big after shrinking, without sending it', async () => {
    // Chuẩn bị mock fetch để theo dõi xem có request nào bị gửi nhầm không
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const page = await render(
      h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }),
    );

    // Chọn ảnh vượt quá dung lượng tối đa
    await pick(
      page,
      new File([new Uint8Array(REVIEW_LIMITS.imageBytes + 1)], 'a.jpg', { type: 'image/jpeg' }),
    );

    // Kiểm tra chặn gửi mạng và báo lỗi cho người dùng
    expect(fetchMock).not.toHaveBeenCalled();
    expect(page.textContent).toContain('Ảnh quá lớn');
  });

  // Đầu vào: form đang có sẵn 2 ảnh (1.jpg, 2.jpg) và request upload ảnh thứ 3 bị treo chưa trả về ngay
  // Hành động: chọn ảnh mới để upload -> trong lúc đang upload thì bấm xoá ảnh 1 -> sau đó hoàn tất upload ảnh 3
  // Kết quả: danh sách hiển thị chỉ còn 2 ảnh (2.jpg và 3.jpg), ảnh 1.jpg đã xoá không bị ghi đè quay lại
  it('does not bring back a photo removed while another one was uploading', async () => {
    // Tạo hàm resolve thủ công để chủ động kiểm soát thời điểm request upload hoàn tất (mô phỏng race condition)
    let finish: (r: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );

    // Render form và bắt đầu upload một ảnh mới (request sẽ tạm dừng chờ gọi finish)
    const page = await render(
      h(ReviewForm, { productId: 'p1', existing, onSaved: () => undefined }),
    );
    await pick(page, new File(['x'], 'a.jpg', { type: 'image/jpeg' }));

    // Trong khi ảnh mới chưa tải xong, người dùng bấm nút bỏ ảnh thứ 1
    await act(async () => {
      page.querySelector<HTMLButtonElement>('[aria-label="Bỏ ảnh 1"]')!.click();
    });

    // Giờ mới cho request upload ảnh số 3 hoàn tất trả về
    await act(async () => {
      finish(
        new Response(JSON.stringify({ data: { url: url(3) }, meta: null, error: null }), {
          status: 201,
        }),
      );
    });
    await settle();

    // Kiểm tra danh sách ảnh đang hiển thị: tổng 2 ảnh và ảnh 1.jpg không xuất hiện lại
    const shown = Array.from(page.querySelectorAll('li img')).map((i) =>
      decodeURIComponent(i.getAttribute('src') ?? ''),
    );
    expect(shown).toHaveLength(2);
    expect(shown.some((s) => s.includes('/1.jpg'))).toBe(false);
  });

  // Đầu vào: hằng số cấu hình REVIEW_LIMITS.imageBytes
  // Hành động: so sánh với ngưỡng 4 MB
  // Kết quả: nhỏ hơn hoặc bằng 4 MB để không bị lỗi 413 Payload Too Large trên Vercel Function
  it('stays under what a Vercel function accepts', () => {
    expect(REVIEW_LIMITS.imageBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
});

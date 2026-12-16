// [Giai đoạn 8 — Frontend Test: BFF, Cookie httpOnly, Refresh & Revalidate] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử hàm `bffFetch` ở phía trình duyệt khi gọi vào các route BFF của Next.js.
 *
 * Tại sao cần kiểm tra:
 * Refresh token chỉ được sử dụng một lần (single-use). Nếu trang giỏ hàng bắn 5 request
 * cùng lúc và tất cả đều gặp lỗi hết hạn access token (`ACCESS_EXPIRED`), chúng bắt buộc
 * phải dùng chung DUY NHẤT một lần gọi `/api/auth/refresh` — nếu bắn 5 lần refresh song song,
 * backend sẽ phát hiện replay token và đăng xuất khách hàng khỏi mọi thiết bị.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bffFetch } from '../lib/bffClient';

type Handler = (
  url: string,
  init?: RequestInit,
) => { status: number; body: unknown };

// Giả lập hàm `fetch` toàn cục bằng callback tuỳ chỉnh trả về status và JSON body
function stubFetch(handler: Handler) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = handler(url, init);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

// Helper tạo định dạng response chuẩn (envelope) thành công và thất bại từ BFF
const envelope = (data: unknown) => ({ data, meta: null, error: null });
const error = (code: string) => ({
  data: null,
  meta: null,
  error: { code, message: code },
});

// Gỡ bỏ stub toàn cục sau mỗi bài test
afterEach(() => vi.unstubAllGlobals());

// Nhóm kiểm thử hành vi của `bffFetch` cho các tình huống gọi API, upload file, refresh song song và lỗi mạng
describe('bffFetch', () => {
  // Bối cảnh: BFF trả về 200 cùng envelope dữ liệu giỏ hàng
  // Hành động: gọi `bffFetch('/api/cart')`
  // Mong đợi: trả về object kết quả chuẩn hoá `{ ok: true, status: 200, data, error: null }`
  it('returns the envelope of a successful call', async () => {
    stubFetch(() => ({ status: 200, body: envelope({ items: [] }) }));

    await expect(bffFetch('/api/cart')).resolves.toEqual({
      ok: true,
      status: 200,
      data: { items: [] },
      error: null,
    });
  });

  // Bối cảnh: client gửi file ảnh bằng `FormData`
  // Hành động: gọi `bffFetch` với `method: 'POST'` và `body: form`
  // Mong đợi: giữ nguyên đối tượng `FormData` và không tự gắn `Content-Type: application/json`
  it('sends FormData without a JSON content type', async () => {
    const fn = stubFetch(() => ({ status: 201, body: envelope({ url: 'u' }) }));
    const form = new FormData();
    form.append('image', new Blob(['x'], { type: 'image/png' }), 'a.png');

    await bffFetch('/api/reviews/images', { method: 'POST', body: form });

    const init = fn.mock.calls[0][1] as RequestInit;
    expect(init.body).toBe(form);
    expect(new Headers(init.headers).get('Content-Type')).toBeNull();
  });

  // Bối cảnh: access token đã hết hạn; 5 request được gọi song song cùng một thời điểm
  // Hành động: bắn đồng thời 5 lệnh `bffFetch` qua `Promise.all`
  // Mong đợi: cả 5 request đều thành công sau khi retry và `/api/auth/refresh` chỉ bị gọi đúng 1 lần duy nhất
  it('shares one refresh between concurrent calls, then retries each once', async () => {
    // Giả lập trạng thái phiên: trước khi refresh trả 401 ACCESS_EXPIRED, sau khi refresh trả 200
    let refreshed = false;
    const fn = stubFetch((url) => {
      if (url === '/api/auth/refresh') {
        refreshed = true;
        return { status: 200, body: envelope({ refreshed: true }) };
      }
      return refreshed
        ? { status: 200, body: envelope({ url }) }
        : { status: 401, body: error('ACCESS_EXPIRED') };
    });

    // Bắn 5 request đồng thời để kiểm tra cơ chế gom refresh (in-flight deduplication)
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => bffFetch(`/api/cart?n=${n}`)),
    );

    // Kiểm tra mọi request đều đã retry thành công và chỉ phát sinh đúng 1 cuộc gọi refresh
    expect(results.every((r) => r.ok)).toBe(true);
    expect(
      fn.mock.calls.filter(([u]) => u === '/api/auth/refresh'),
    ).toHaveLength(1);
  });

  // Bối cảnh: request ban đầu báo `ACCESS_EXPIRED` và lần gọi `/api/auth/refresh` cũng thất bại (401 `UNAUTHENTICATED`)
  // Hành động: gọi `bffFetch('/api/cart')`
  // Mong đợi: trả kết quả lỗi `UNAUTHENTICATED` và dừng hẳn (chỉ gọi fetch 2 lần: 1 lần gốc + 1 lần refresh, không lặp vô hạn)
  it('reports UNAUTHENTICATED when the refresh fails, without looping', async () => {
    const fn = stubFetch((url) => (
      url === '/api/auth/refresh'
        ? { status: 401, body: error('UNAUTHENTICATED') }
        : { status: 401, body: error('ACCESS_EXPIRED') }
    ));

    const res = await bffFetch('/api/cart');

    expect(res).toMatchObject({
      ok: false,
      status: 401,
      error: { code: 'UNAUTHENTICATED' },
    });
    // Đúng 2 lần gọi: 1 lần gọi API gốc + 1 lần refresh, tuyệt đối không retry lại
    expect(fn).toHaveBeenCalledTimes(2);
  });

  // Bối cảnh: gửi payload JSON thông thường (ví dụ thêm sản phẩm vào giỏ hàng)
  // Hành động: gọi `bffFetch` với `method: 'POST'` và object body
  // Mong đợi: gắn `credentials: 'same-origin'` (để gửi cookie), `Content-Type: application/json` và chuỗi hoá JSON
  it('sends JSON bodies and the same-origin credentials', async () => {
    const fn = stubFetch(() => ({ status: 201, body: envelope({}) }));

    await bffFetch('/api/cart/items', {
      method: 'POST',
      body: { variantId: 'v', quantity: 1 },
    });

    const init = fn.mock.calls[0][1] as RequestInit;
    expect(init.credentials).toBe('same-origin');
    expect(new Headers(init.headers).get('Content-Type')).toBe(
      'application/json',
    );
    expect(init.body).toBe(JSON.stringify({ variantId: 'v', quantity: 1 }));
  });

  // Bối cảnh: trình duyệt mất mạng khiến `fetch` ném ra `TypeError`
  // Hành động: gọi `bffFetch('/api/cart')`
  // Mong đợi: bắt lỗi an toàn và trả về object `{ ok: false, status: 0, error: { code: 'NETWORK_ERROR' } }` thay vì throw
  it('turns a network failure into an error result instead of throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );

    await expect(bffFetch('/api/cart')).resolves.toMatchObject({
      ok: false,
      status: 0,
      error: { code: 'NETWORK_ERROR' },
    });
  });
});

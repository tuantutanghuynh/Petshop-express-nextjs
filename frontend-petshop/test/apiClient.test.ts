// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho HTTP client dùng chung (`apiFetch` và `ApiRequestError`).
 *
 * Kiểm tra các hành vi cốt lõi khi frontend gọi backend API:
 * - Ghép đúng base URL từ cấu hình và trả về envelope `{ data, meta, error }`.
 * - Chuyển phản hồi lỗi HTTP non-2xx thành `ApiRequestError` mang đủ `status`, `code`, `message`.
 * - Xử lý đúng các tình huống sự cố: body rỗng, phản hồi không phải JSON (HTML 502), mất mạng.
 * - Chính sách bảo mật header `X-Internal-Secret`: chỉ đính kèm khi chạy ở phía server (SSR)
 *   để được miễn rate limit, tuyệt đối không bao giờ gửi từ trình duyệt.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, apiFetch } from '../lib/apiClient';

// Helper tạo mock `fetch` trả về phản hồi JSON với HTTP status và body chỉ định.
const reply = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });

// Khôi phục global (`fetch`, `window`) và biến môi trường sau mỗi test để tránh ảnh hưởng chéo.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// Nhóm test hành vi gọi API và xử lý lỗi của `apiFetch`.
describe('apiFetch', () => {
  // Bối cảnh: API trả về HTTP 200 cùng envelope chuẩn `{ data: [1], meta: null, error: null }`
  // → Gọi `apiFetch('/blog', { cache: 'no-store' })`
  // → Mong đợi: Gọi đúng URL đầy đủ (`http://api.test/api/v1/blog`), truyền tiếp options và trả về JSON.
  it('calls the configured base URL and returns the envelope', async () => {
    const fetchMock = reply(200, { data: [1], meta: null, error: null });
    vi.stubGlobal('fetch', fetchMock);

    const json = await apiFetch<number[]>('/blog', { cache: 'no-store' });

    expect(fetchMock).toHaveBeenCalledWith('http://api.test/api/v1/blog', { cache: 'no-store' });
    expect(json.data).toEqual([1]);
  });

  // Bối cảnh: Backend trả về HTTP 404 kèm object lỗi có `code` và `message`
  // → Gọi `apiFetch('/blog/x')`
  // → Mong đợi: Ném ra instance của `ApiRequestError` giữ nguyên `status`, `code`, `message`.
  it('throws ApiRequestError carrying status and code for a non-2xx answer', async () => {
    vi.stubGlobal(
      'fetch',
      reply(404, {
        data: null,
        error: { code: 'POST_NOT_FOUND', message: 'Không tìm thấy' },
      }),
    );

    const error = await apiFetch('/blog/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 404,
      code: 'POST_NOT_FOUND',
      message: 'Không tìm thấy',
    });
  });

  // Bối cảnh: Backend trả HTTP 500 với body rỗng `{}` không có trường `error.message`
  // → Gọi `apiFetch('/x')`
  // → Mong đợi: Reject với thông báo mặc định `'Yêu cầu thất bại'`.
  it('falls back to a generic message when the error body has none', async () => {
    vi.stubGlobal('fetch', reply(500, {}));
    await expect(apiFetch('/x')).rejects.toThrow('Yêu cầu thất bại');
  });

  // Bối cảnh: Reverse proxy trả về trang lỗi HTML 502 nên `res.json()` ném `SyntaxError`
  // → Gọi `apiFetch('/x')`
  // → Mong đợi: Giữ nguyên lỗi `SyntaxError` để caller biết phản hồi không phải JSON hợp lệ.
  it('rejects when the server answers with a non-JSON body (e.g. an HTML 502 page)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      }),
    );
    await expect(apiFetch('/x')).rejects.toBeInstanceOf(SyntaxError);
  });

  // Bối cảnh: Lỗi mạng làm `fetch` reject với `TypeError('Failed to fetch')`
  // → Gọi `apiFetch('/x')`
  // → Mong đợi: Lỗi mạng được truyền thẳng ra ngoài mà không bị nuốt mất.
  it('propagates a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiFetch('/x')).rejects.toThrow('Failed to fetch');
  });

  // Nhóm test header bí mật `X-Internal-Secret`:
  // Khi SSR gọi API từ một IP duy nhất của server Next.js, backend chỉ miễn rate limiter nếu có
  // header này. Tuy nhiên secret tuyệt đối không được gửi từ trình duyệt (sẽ bị lộ qua DevTools),
  // vì `apiFetch` cũng được gọi ở client (ví dụ trang đăng nhập admin).
  describe('X-Internal-Secret', () => {
    // Helper đọc đối tượng `Headers` từ lần gọi `fetch` đầu tiên.
    const headersOf = (fetchMock: ReturnType<typeof vi.fn>) =>
      new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers);

    // Bối cảnh: Chạy trên server (`window === undefined`) và có biến môi trường `INTERNAL_API_SECRET`
    // → Gọi `apiFetch` kèm header riêng (`X-Brand-Slug`) và option `cache`
    // → Mong đợi: Tự động chèn `X-Internal-Secret` đồng thời giữ nguyên header & options của caller.
    it("is added on the server when INTERNAL_API_SECRET is set, keeping the caller's headers", async () => {
      vi.stubEnv('INTERNAL_API_SECRET', 'server-only-secret');
      vi.stubGlobal('window', undefined);
      const fetchMock = reply(200, { data: null, meta: null, error: null });
      vi.stubGlobal('fetch', fetchMock);

      await apiFetch('/blog', {
        headers: { 'X-Brand-Slug': 'petshop' },
        cache: 'no-store',
      });

      const h = headersOf(fetchMock);
      expect(h.get('X-Internal-Secret')).toBe('server-only-secret');
      expect(h.get('X-Brand-Slug')).toBe('petshop');
      expect((fetchMock.mock.calls[0][1] as RequestInit).cache).toBe('no-store');
    });

    // Bối cảnh: Chạy trên trình duyệt (môi trường jsdom có `window`), kể cả khi biến env có tồn tại
    // → Gọi `apiFetch('/auth/login', { method: 'POST' })`
    // → Mong đợi: Không bao giờ gửi header `X-Internal-Secret`.
    it('is never sent from the browser, even if the variable is somehow defined', async () => {
      vi.stubEnv('INTERNAL_API_SECRET', 'server-only-secret');
      const fetchMock = reply(200, { data: null, meta: null, error: null });
      vi.stubGlobal('fetch', fetchMock);

      await apiFetch('/auth/login', { method: 'POST' });

      expect(headersOf(fetchMock).get('X-Internal-Secret')).toBeNull();
    });

    // Bối cảnh: Chạy trên server nhưng `INTERNAL_API_SECRET` bị bỏ trống
    // → Gọi `apiFetch('/blog')`
    // → Mong đợi: Không gắn header `X-Internal-Secret` rỗng lên request.
    it('is not sent on the server when INTERNAL_API_SECRET is unset or empty', async () => {
      vi.stubEnv('INTERNAL_API_SECRET', '');
      vi.stubGlobal('window', undefined);
      const fetchMock = reply(200, { data: null, meta: null, error: null });
      vi.stubGlobal('fetch', fetchMock);

      await apiFetch('/blog');

      expect(headersOf(fetchMock).get('X-Internal-Secret')).toBeNull();
    });
  });
});

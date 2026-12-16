// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho lớp xác thực trang quản trị (`lib/adminAuth.ts`).
 *
 * Mục đích:
 * - Đảm bảo các trang admin luôn gọi qua Next.js relay (`/api/admin/*`) kèm httpOnly
 *   session cookie (theo ADR-029), không đọc hay gắn Bearer token từ trình duyệt.
 * - Kiểm tra cơ chế tự động làm mới phiên (refresh token) qua hàng đợi dùng chung khi
 *   access cookie hết hạn, kể cả khi nhiều request chạy song song.
 * - Kiểm tra hành vi chuyển hướng về trang đăng nhập khi hết phiên, xử lý lỗi mạng /
 *   phản hồi không phải JSON, và dọn dẹp token cũ còn sót trong localStorage.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminLogout, authFetch, clearLegacyTokens } from '../lib/adminAuth';

// Lưu lại URL và cấu hình của mỗi lần gọi `fetch` để kiểm chứng trong test.
type Call = {
  url: string;
  init: RequestInit;
};

// Helper tạo cấu trúc response envelope chuẩn `{ data, meta, error }` của backend.
const envelope = (
  data: unknown,
  error: { code: string } | null = null,
  meta: unknown = null,
) => ({ data, meta, error });

// Helper tạo đối tượng Response JSON với status code và body mong muốn.
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * Giả lập Next.js BFF server bằng cách mock hàm `fetch` toàn cục.
 * Mặc định access cookie ở trạng thái "đã hết hạn" cho đến khi `/api/auth/refresh`
 * chạy thành công 1 lần.
 */
function installServer(options: { refreshOk?: boolean; noSession?: boolean } = {}) {
  const calls: Call[] = [];
  let fresh = false;

  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });

    // Giả lập endpoint làm mới phiên (có độ trễ nhỏ 10ms để test gọi song song).
    if (url === '/api/auth/refresh') {
      await new Promise((r) => setTimeout(r, 10));
      if (options.refreshOk === false) {
        return jsonResponse(401, envelope(null, { code: 'UNAUTHENTICATED' }));
      }
      fresh = true;
      return jsonResponse(200, envelope({ refreshed: true }));
    }

    // Giả lập endpoint đăng xuất.
    if (url === '/api/auth/logout') {
      return jsonResponse(200, envelope({ loggedOut: true }));
    }

    // Giả lập trường hợp người dùng hoàn toàn chưa có phiên đăng nhập.
    if (options.noSession) {
      return jsonResponse(401, envelope(null, { code: 'UNAUTHENTICATED' }));
    }

    // Giả lập access cookie hết hạn trước khi được refresh.
    if (!fresh) {
      return jsonResponse(401, envelope(null, { code: 'ACCESS_EXPIRED' }));
    }

    // Khi phiên đã tươi mới, trả về dữ liệu bí mật kèm metadata phân trang.
    return jsonResponse(200, envelope('secret', null, { page: 1, total: 3 }));
  });

  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

// Helper trích xuất đối tượng Headers từ một lần gọi fetch đã ghi nhận.
const headersOf = (call: Call) => new Headers(call.init.headers);

// Dọn sạch localStorage trước mỗi test và khôi phục các biến toàn cục (fetch, location) sau mỗi test.
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

// Nhóm kiểm thử hàm `authFetch`: gửi request, tự động refresh, xử lý hết phiên và lỗi mạng.
describe('authFetch', () => {
  // Đầu vào: gọi POST kèm JSON body và cố tình truyền header Authorization cũ.
  // Hành động: gọi `authFetch('/blog/admin/list', ...)`.
  // Mong đợi: request đi qua `/api/admin/...`, gửi kèm cookie same-origin, đặt Content-Type JSON và loại bỏ header Authorization.
  it('calls the Next relay with the session cookie, a JSON body type and no bearer token', async () => {
    // Chuẩn bị server giả trả về 200 ngay ở lần gọi đầu tiên.
    const { calls, fetchMock } = installServer();
    fetchMock.mockImplementationOnce(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return jsonResponse(200, envelope(1));
    });

    // Thực hiện gọi API với Authorization giả định bị cũ.
    await authFetch('/blog/admin/list', {
      method: 'POST',
      body: JSON.stringify({ a: 1 }),
      headers: { Authorization: 'Bearer stale' },
    });

    // Kiểm tra URL relay, chế độ cookie và các header được gửi đi.
    expect(calls[0].url).toBe('/api/admin/blog/admin/list');
    expect(calls[0].init.credentials).toBe('same-origin');
    expect(headersOf(calls[0]).get('Content-Type')).toBe('application/json');
    expect(headersOf(calls[0]).get('Authorization')).toBeNull();
  });

  // Đầu vào: payload dạng FormData để tải ảnh lên.
  // Hành động: gọi `authFetch('/uploads/image', { method: 'POST', body: form })`.
  // Mong đợi: không tự ý ép header `Content-Type: application/json` (để trình duyệt tự gắn multipart boundary).
  it('does not force a JSON content type on FormData uploads', async () => {
    const { calls } = installServer();
    const form = new FormData();
    form.append('image', new Blob(['x']), 'a.png');

    await authFetch('/uploads/image', { method: 'POST', body: form });

    expect(headersOf(calls[0]).get('Content-Type')).toBeNull();
  });

  // Đầu vào: server trả về envelope thành công có `meta`, và envelope lỗi 422 `VALIDATION_ERROR`.
  // Hành động: gọi `authFetch` hai lần tương ứng với hai phản hồi mock.
  // Mong đợi: trả về nguyên vẹn cả `{ data, meta, error }` và giữ nguyên mã lỗi backend trả về.
  it('returns the whole envelope, meta included, and backend errors as they are', async () => {
    const { fetchMock } = installServer();

    // Trường hợp thành công kèm thông tin phân trang trong `meta`.
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(200, envelope(['a'], null, { page: 2, total: 9 })),
    );
    expect(await authFetch('/products/admin')).toEqual({
      data: ['a'],
      meta: { page: 2, total: 9 },
      error: null,
    });

    // Trường hợp backend trả lỗi nghiệp vụ (422).
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(422, envelope(null, { code: 'VALIDATION_ERROR' })),
    );
    expect(
      (await authFetch('/products/admin', { method: 'POST', body: '{}' })).error,
    ).toEqual({ code: 'VALIDATION_ERROR' });
  });

  // Đầu vào: access cookie đang hết hạn, refresh endpoint hoạt động bình thường.
  // Hành động: gọi `authFetch('/blog/admin/list')`.
  // Mong đợi: tự động gọi `/api/auth/refresh` một lần rồi gọi lại request ban đầu và trả về dữ liệu `'secret'`.
  it('refreshes once and retries when the access cookie has expired', async () => {
    const { calls } = installServer();

    const json = await authFetch('/blog/admin/list');

    expect(json.data).toBe('secret');
    expect(calls.map((c) => c.url)).toEqual([
      '/api/admin/blog/admin/list',
      '/api/auth/refresh',
      '/api/admin/blog/admin/list',
    ]);
  });

  // Đầu vào: access cookie hết hạn và có 5 request chạy đồng thời qua `Promise.all`.
  // Hành động: gửi song song 5 lần `authFetch('/blog/admin/list')`.
  // Mong đợi: cả 5 request đều nhận được `'secret'`, nhưng `/api/auth/refresh` chỉ bị gọi đúng 1 lần nhờ hàng đợi dùng chung.
  it('shares ONE refresh between concurrent expired calls', async () => {
    const { calls } = installServer();

    // Bắn 5 request đồng thời để kiểm tra chống gọi refresh trùng lặp (single-flight).
    const results = await Promise.all(
      Array.from({ length: 5 }, () => authFetch('/blog/admin/list')),
    );

    expect(results.every((r) => r.data === 'secret')).toBe(true);
    expect(calls.filter((c) => c.url === '/api/auth/refresh')).toHaveLength(1);
  });

  // Đầu vào: access cookie hết hạn và `/api/auth/refresh` thất bại (401).
  // Hành động: gọi `authFetch('/blog/admin/list')` khi đang ở `/admin/posts`.
  // Mong đợi: ném lỗi `'Session expired'` và điều hướng trình duyệt về `/admin/login`.
  it('sends the admin to the login page when the refresh fails', async () => {
    installServer({ refreshOk: false });
    const location = { href: '/admin/posts' };
    vi.stubGlobal('location', location);

    await expect(authFetch('/blog/admin/list')).rejects.toThrow('Session expired');
    expect(location.href).toBe('/admin/login');
  });

  // Đầu vào: người dùng hoàn toàn không có session (`UNAUTHENTICATED`, không phải `ACCESS_EXPIRED`).
  // Hành động: gọi `authFetch('/orders/admin')`.
  // Mong đợi: ném lỗi `'Session expired'` ngay lập tức mà không lãng phí request gọi `/api/auth/refresh`.
  it('does not try to refresh when there is no session at all', async () => {
    const { calls } = installServer({ noSession: true });
    vi.stubGlobal('location', { href: '/admin' });

    await expect(authFetch('/orders/admin')).rejects.toThrow('Session expired');
    expect(calls.some((c) => c.url === '/api/auth/refresh')).toBe(false);
  });

  // Đầu vào: `fetch` ném TypeError mô phỏng mất kết nối mạng.
  // Hành động: gọi `authFetch('/auth/me')`.
  // Mong đợi: không văng exception làm sập UI mà trả về envelope lỗi với `data: null`, mã `'NETWORK_ERROR'` và có thông báo lỗi.
  it('answers with an error envelope instead of throwing when the connection is lost', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    const res = await authFetch('/auth/me');

    expect(res.data).toBeNull();
    expect(res.error?.code).toBe('NETWORK_ERROR');
    expect(res.error?.message).toBeTruthy();
  });

  // Đầu vào: server/proxy trả về trang HTML 502 thay vì JSON.
  // Hành động: gọi `authFetch('/products/admin')`.
  // Mong đợi: bắt lỗi parse JSON và trả về envelope lỗi với mã `'BAD_RESPONSE'`.
  it('answers with an error envelope when the server sends a page instead of JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })),
    );

    expect((await authFetch('/products/admin')).error?.code).toBe('BAD_RESPONSE');
  });
});

// Nhóm kiểm thử dọn dẹp token kiểu cũ (localStorage) và quy trình đăng xuất admin.
describe('legacy tokens', () => {
  // Đầu vào: localStorage đang chứa cả token đăng nhập cũ lẫn dữ liệu khác không liên quan.
  // Hành động: gọi `clearLegacyTokens()`.
  // Mong đợi: chỉ xoá đúng 2 khóa token cũ (`miniecom_access_token`, `miniecom_refresh_token`), giữ nguyên khóa `unrelated`.
  it('removes the tokens the old localStorage login left behind', () => {
    localStorage.setItem('miniecom_access_token', 'a');
    localStorage.setItem('miniecom_refresh_token', 'r');
    localStorage.setItem('unrelated', 'keep');

    clearLegacyTokens();

    expect(localStorage.getItem('miniecom_access_token')).toBeNull();
    expect(localStorage.getItem('miniecom_refresh_token')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('keep');
  });

  // Đầu vào: có sẵn server giả và một token cũ còn nằm trong localStorage.
  // Hành động: gọi `adminLogout()`.
  // Mong đợi: gửi `POST /api/auth/logout` để kết thúc phiên BFF đồng thời xoá sạch token cũ trong localStorage.
  it('adminLogout ends the BFF session and clears leftovers', async () => {
    const { calls } = installServer();
    localStorage.setItem('miniecom_access_token', 'a');

    await adminLogout();

    expect(calls.map((c) => [c.url, c.init.method])).toEqual([
      ['/api/auth/logout', 'POST'],
    ]);
    expect(localStorage.getItem('miniecom_access_token')).toBeNull();
  });
});

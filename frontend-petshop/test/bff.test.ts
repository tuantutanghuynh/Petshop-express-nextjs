// [Giai đoạn 8 — Frontend Test: BFF, Cookie httpOnly, Refresh & Revalidate] Xem: docs/REBUILD_INDEX.md
// @vitest-environment node

/**
 * Kiểm thử lớp BFF (Backend-for-Frontend) của Next.js: quản lý cookie phiên đăng nhập,
 * xác định IP khách hàng, kiểm tra cùng nguồn gốc (chống CSRF), và chuyển tiếp request sang Express.
 *
 * Các quy tắc bảo mật và vận hành quan trọng được kiểm chứng:
 * - Token (accessToken / refreshToken) không bao giờ rò rỉ về trình duyệt qua JSON body,
 *   chỉ được lưu trong httpOnly cookie.
 * - Chỉ duy nhất `POST /api/auth/refresh` được phép xoay vòng (rotate) refresh token (dùng 1 lần,
 *   không có thời gian ân hạn — nếu 2 request refresh chạy cùng lúc khách sẽ bị đăng xuất).
 *   Mọi route khác khi hết access token chỉ trả `ACCESS_EXPIRED`.
 * - Refresh sẽ bỏ qua (no-op) nếu access cookie mới đã tồn tại (do tab khác vừa refresh xong).
 * - Mọi request chuyển tiếp tới backend đều mang đủ `Authorization`, `X-Brand-Slug`,
 *   `X-Internal-Secret` và `X-Client-IP`.
 * - Các thao tác ghi dữ liệu phải xuất phát từ cùng origin để chống tấn công CSRF.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cookieNames,
  cookieOptions,
  type CookieOptions,
} from '../lib/bff/cookies';
import { clientIpFrom } from '../lib/bff/clientIp';
import { isSameOrigin } from '../lib/bff/origin';
import {
  login,
  logout,
  optionalSession,
  proxy,
  refresh,
  relayPublic,
  type CookieJar,
} from '../lib/bff/session';

const API = 'http://api.test/api/v1';

// Kho cookie giả lập trên bộ nhớ, hành xử giống trình duyệt: ghi cookie với maxAge = 0 sẽ xoá cookie đó
class MemoryJar implements CookieJar {
  store = new Map<string, string>();
  writes: Array<{ name: string; options: CookieOptions }> = [];

  get(name: string) {
    return this.store.get(name);
  }

  set(name: string, value: string, options?: CookieOptions) {
    if (options) {
      this.writes.push({ name, options });
    }
    if (options?.maxAge === 0) {
      this.store.delete(name);
    } else {
      this.store.set(name, value);
    }
  }
}

type Call = { url: string; init: RequestInit };
let calls: Call[];

// Giả lập backend Express theo hàng đợi response: mỗi lần gọi fetch sẽ lấy lần lượt response tiếp theo
// và ghi lại toàn bộ URL + RequestInit vào mảng `calls` để kiểm tra header/body gửi đi
function backend(...responses: Array<[number, unknown]>) {
  calls = [];
  const queue = [...responses];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const [status, body] = queue.shift() ?? [
        500,
        { data: null, error: { code: 'NO_MOCK' } },
      ];
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}

// Helper lấy giá trị một header cụ thể từ cuộc gọi fetch đã ghi nhận
const header = (c: Call, name: string) => new Headers(c.init.headers).get(name);
const names = cookieNames(false);
const ctx = { clientIp: '203.0.113.7' };

// Thiết lập biến môi trường chuẩn trước mỗi bài test
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', API);
  vi.stubEnv('INTERNAL_API_SECRET', 'srv-secret');
  vi.stubEnv('NEXT_PUBLIC_BRAND_SLUG', 'petshop');
  vi.stubEnv('APP_ENV', 'development');
});

// Khôi phục lại biến môi trường và global stub sau mỗi bài test
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Nhóm kiểm thử cấu hình tên và thuộc tính bảo mật của cookie theo môi trường
describe('cookies', () => {
  // Bối cảnh: so sánh môi trường production (true) và môi trường dev (false)
  // Hành động: gọi `cookieNames` và `cookieOptions`
  // Mong đợi: production dùng tiền tố `__Host-` kèm `secure: true`; dev không có tiền tố và `secure: false`
  it('uses the __Host- prefix and Secure only in production', () => {
    expect(cookieNames(true).access).toBe('__Host-sc_at');
    expect(cookieNames(false).access).toBe('sc_at');
    expect(cookieOptions(true, 60)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60,
    });
    expect(cookieOptions(false, 60)).toMatchObject({
      httpOnly: true,
      secure: false,
    });
  });
});

// Nhóm kiểm thử trích xuất địa chỉ IP thật của khách hàng từ HTTP headers
describe('clientIpFrom', () => {
  // Bối cảnh: headers có thể chứa `X-Forwarded-For` nhiều IP, `X-Real-IP` (IPv6), giá trị rác hoặc rỗng
  // Hành động: gọi `clientIpFrom` với từng bộ header
  // Mong đợi: ưu tiên IP hợp lệ đầu tiên trong `X-Forwarded-For`, kế đến `X-Real-IP`, trả `undefined` nếu không hợp lệ
  it('takes the first valid address of X-Forwarded-For, then X-Real-IP', () => {
    expect(
      clientIpFrom(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })),
    ).toBe('203.0.113.9');
    expect(clientIpFrom(new Headers({ 'x-real-ip': '2001:db8::1' }))).toBe(
      '2001:db8::1',
    );
    expect(
      clientIpFrom(new Headers({ 'x-forwarded-for': 'garbage' })),
    ).toBeUndefined();
    expect(clientIpFrom(new Headers())).toBeUndefined();
  });
});

// Nhóm kiểm thử kiểm tra cùng nguồn gốc (origin) nhằm phòng chống CSRF
describe('isSameOrigin', () => {
  // Bối cảnh: đối chiếu header Origin gửi lên với origin chính thức `https://shop.vn`
  // Hành động: gọi `isSameOrigin` với origin khớp, khác domain, subdomain giả mạo và null
  // Mong đợi: chỉ trả `true` khi khớp chính xác hoàn toàn, mọi trường hợp khác đều bị từ chối (`false`)
  it('accepts only our own origin', () => {
    expect(isSameOrigin('https://shop.vn', 'https://shop.vn')).toBe(true);
    expect(isSameOrigin('https://evil.example', 'https://shop.vn')).toBe(false);
    expect(
      isSameOrigin('https://shop.vn.evil.example', 'https://shop.vn'),
    ).toBe(false);
    expect(isSameOrigin(null, 'https://shop.vn')).toBe(false);
  });
});

// Nhóm kiểm thử luồng đăng nhập qua BFF
describe('login', () => {
  // Bối cảnh: backend trả về thông tin user cùng cặp `accessToken` và `refreshToken`
  // Hành động: gọi `login(jar, credentials, ctx)`
  // Mong đợi: lưu cả 2 token vào cookie, response trả về chỉ còn `user` (không chứa token),
  // đồng thời gửi đúng URL kèm `X-Client-IP` và `X-Internal-Secret` tới backend
  it('stores both tokens in cookies and returns only the user', async () => {
    // Chuẩn bị response đăng nhập thành công từ backend
    backend([
      200,
      {
        data: {
          user: { id: 'u1', email: 'a@b.vn' },
          accessToken: 'AT',
          refreshToken: 'RT',
        },
        meta: null,
        error: null,
      },
    ]);
    const jar = new MemoryJar();

    // Gọi hàm login qua BFF
    const res = await login(jar, { email: 'a@b.vn', password: 'x' }, ctx);

    // Kiểm tra kết quả trả về không lộ token, cookie được lưu đủ và header nội bộ đầy đủ
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: { user: { id: 'u1', email: 'a@b.vn' } },
      meta: null,
      error: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/AT|RT/);
    expect(jar.get(names.access)).toBe('AT');
    expect(jar.get(names.refresh)).toBe('RT');
    expect(calls[0].url).toBe(`${API}/auth/login`);
    expect(header(calls[0], 'X-Client-IP')).toBe('203.0.113.7');
    expect(header(calls[0], 'X-Internal-Secret')).toBe('srv-secret');
  });

  // Bối cảnh: backend từ chối đăng nhập do giới hạn tần suất (429 RATE_LIMITED)
  // Hành động: gọi `login`
  // Mong đợi: chuyển nguyên mã lỗi và status về client, không ghi bất kỳ cookie nào
  it('passes backend errors through and sets no cookie', async () => {
    backend([
      429,
      {
        data: null,
        meta: null,
        error: { code: 'RATE_LIMITED', message: 'm' },
      },
    ]);
    const jar = new MemoryJar();

    const res = await login(jar, { email: 'a@b.vn', password: 'x' }, ctx);

    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({ code: 'RATE_LIMITED' });
    expect(jar.store.size).toBe(0);
  });
});

// Nhóm kiểm thử chuyển tiếp (proxy) các API yêu cầu đăng nhập từ BFF sang backend
describe('proxy', () => {
  // Bối cảnh: khách đã có access cookie hợp lệ
  // Hành động: gọi `proxy` cho `GET /cart`
  // Mong đợi: chuyển tiếp đúng URL với `Authorization: Bearer AT`, `X-Brand-Slug` và `X-Client-IP`
  it('relays with the access token, brand and visitor IP', async () => {
    backend([200, { data: { items: [] }, meta: null, error: null }]);
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');

    const res = await proxy(jar, { path: '/cart', method: 'GET' }, ctx);

    expect(res.status).toBe(200);
    expect(calls[0].url).toBe(`${API}/cart`);
    expect(header(calls[0], 'Authorization')).toBe('Bearer AT');
    expect(header(calls[0], 'X-Brand-Slug')).toBe('petshop');
    expect(header(calls[0], 'X-Client-IP')).toBe('203.0.113.7');
  });

  // Bối cảnh: thực hiện 2 request liên tiếp qua `proxy`
  // Hành động: gọi `proxy` hai lần tới `/cart`
  // Mong đợi: mỗi lần gọi có một `X-Request-Id` duy nhất và khớp định dạng mà backend chấp nhận
  it('gives every backend call its own request id, in the form the backend keeps', async () => {
    backend(
      [200, { data: {}, meta: null, error: null }],
      [200, { data: {}, meta: null, error: null }],
    );
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');

    await proxy(jar, { path: '/cart', method: 'GET' }, ctx);
    await proxy(jar, { path: '/cart', method: 'GET' }, ctx);

    const [first, second] = [
      header(calls[0], 'X-Request-Id'),
      header(calls[1], 'X-Request-Id'),
    ];
    // Định dạng khớp với middleware backend/middlewares/requestLogger.ts
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    expect(second).not.toBe(first);
  });

  // Bối cảnh: khách tải ảnh đánh giá sản phẩm lên dưới dạng FormData
  // Hành động: gọi `proxy` với `POST /reviews/images` và body là FormData
  // Mong đợi: giữ nguyên đối tượng FormData và không tự gán `Content-Type` để fetch tự sinh multipart boundary
  it('relays a FormData body as is (review photos), letting fetch set the multipart boundary', async () => {
    backend([201, { data: { url: 'u' }, meta: null, error: null }]);
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');
    const form = new FormData();
    form.append(
      'image',
      new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }),
      'a.jpg',
    );

    await proxy(
      jar,
      { path: '/reviews/images', method: 'POST', body: form },
      ctx,
    );

    expect(calls[0].init.body).toBe(form);
    expect(header(calls[0], 'Content-Type')).toBeNull();
  });

  // Bối cảnh: tạo đơn hàng có truyền `idempotencyKey` để tránh tạo trùng đơn
  // Hành động: gọi `proxy` cho `POST /orders` kèm `idempotencyKey`
  // Mong đợi: header `Idempotency-Key` được chuyển nguyên vẹn sang backend
  it('forwards an Idempotency-Key when given', async () => {
    backend([201, { data: {}, meta: null, error: null }]);
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');

    await proxy(
      jar,
      {
        path: '/orders',
        method: 'POST',
        body: {},
        idempotencyKey: 'k_12345678',
      },
      ctx,
    );

    expect(header(calls[0], 'Idempotency-Key')).toBe('k_12345678');
  });

  // Bối cảnh: access cookie đã hết hạn/mất nhưng vẫn còn refresh cookie
  // Hành động: gọi `proxy` tới `/cart`
  // Mong đợi: trả ngay 401 `ACCESS_EXPIRED` mà không gọi backend, và giữ nguyên refresh cookie (không rotate ở đây)
  it('answers ACCESS_EXPIRED without calling the backend when only the refresh cookie is left', async () => {
    backend();
    const jar = new MemoryJar();
    jar.set(names.refresh, 'RT');

    const res = await proxy(jar, { path: '/cart', method: 'GET' }, ctx);

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'ACCESS_EXPIRED' });
    expect(calls).toHaveLength(0);
    // Refresh token tuyệt đối không được xoay vòng trong hàm proxy
    expect(jar.get(names.refresh)).toBe('RT');
  });

  // Bối cảnh: khách chưa đăng nhập (không có cả access lẫn refresh cookie)
  // Hành động: gọi `proxy` tới `/cart`
  // Mong đợi: trả 401 với mã lỗi `UNAUTHENTICATED`
  it('answers UNAUTHENTICATED when there is no session at all', async () => {
    backend();

    const res = await proxy(
      new MemoryJar(),
      { path: '/cart', method: 'GET' },
      ctx,
    );

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  // Bối cảnh: access cookie vẫn còn nhưng backend từ chối với 401 `INVALID_TOKEN`
  // Hành động: gọi `proxy` tới `/cart`
  // Mong đợi: xoá access cookie cũ, giữ nguyên refresh cookie và trả `ACCESS_EXPIRED` để client chủ động refresh
  it('drops an access token the backend rejects, so the client refreshes', async () => {
    backend([401, { data: null, meta: null, error: { code: 'INVALID_TOKEN' } }]);
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');
    jar.set(names.refresh, 'RT');

    const res = await proxy(jar, { path: '/cart', method: 'GET' }, ctx);

    expect(res.body.error).toMatchObject({ code: 'ACCESS_EXPIRED' });
    expect(jar.get(names.access)).toBeUndefined();
    expect(jar.get(names.refresh)).toBe('RT');
  });
});

// Nhóm kiểm thử cơ chế làm mới phiên (refresh token) qua BFF
describe('refresh', () => {
  // Bối cảnh: trong jar đã có sẵn access cookie mới (tình huống tab khác vừa refresh xong trước đó)
  // Hành động: gọi `refresh`
  // Mong đợi: trả 200 ngay lập tức và không gọi backend (tránh reuse refresh token)
  it('is a no-op while a fresh access cookie exists (another tab already refreshed)', async () => {
    backend();
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');
    jar.set(names.refresh, 'RT');

    const res = await refresh(jar, ctx);

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  // Bối cảnh: chỉ còn refresh cookie `RT` và backend cấp cặp token mới `AT2`/`RT2`
  // Hành động: gọi `refresh`
  // Mong đợi: gửi `RT` lên backend, cập nhật cả 2 cookie sang `AT2`/`RT2`, và không lộ token trong JSON trả về
  it('rotates both cookies', async () => {
    backend([
      200,
      {
        data: { accessToken: 'AT2', refreshToken: 'RT2' },
        meta: null,
        error: null,
      },
    ]);
    const jar = new MemoryJar();
    jar.set(names.refresh, 'RT');

    const res = await refresh(jar, ctx);

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/AT2|RT2/);
    expect(jar.get(names.access)).toBe('AT2');
    expect(jar.get(names.refresh)).toBe('RT2');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      refreshToken: 'RT',
    });
  });

  // Bối cảnh: backend từ chối refresh token (401 `INVALID_REFRESH_TOKEN`)
  // Hành động: gọi `refresh`
  // Mong đợi: trả 401 `UNAUTHENTICATED` và xoá sạch toàn bộ cookie phiên đăng nhập
  it('ends the session when the backend refuses the refresh token', async () => {
    backend([
      401,
      { data: null, meta: null, error: { code: 'INVALID_REFRESH_TOKEN' } },
    ]);
    const jar = new MemoryJar();
    jar.set(names.refresh, 'RT');

    const res = await refresh(jar, ctx);

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(jar.store.size).toBe(0);
  });
});

// Nhóm kiểm thử luồng đăng xuất qua BFF
describe('logout', () => {
  // Lưu ý kỹ thuật: cookie có tiền tố `__Host-` chỉ được trình duyệt chấp nhận (và xoá bỏ)
  // khi header `Set-Cookie` có đầy đủ `Secure` và `Path=/`. Hàm `cookies().delete()` mặc định của Next.js
  // bỏ sót cờ `Secure`, khiến cookie ở production không bị xoá và khách vẫn bị kẹt trạng thái đăng nhập.
  // Bối cảnh: môi trường production với cặp cookie `__Host-*` đang tồn tại
  // Hành động: gọi `logout`
  // Mong đợi: xoá sạch cookie trong jar bằng cách ghi `maxAge: 0` kèm đúng đủ thuộc tính `secure: true`, `path: '/'`
  it('expires the production cookies with the same attributes they were set with', async () => {
    vi.stubEnv('APP_ENV', 'production');
    backend([200, { data: {}, meta: null, error: null }]);
    const jar = new MemoryJar();
    const prod = cookieNames(true);
    jar.store.set(prod.access, 'AT');
    jar.store.set(prod.refresh, 'RT');

    await logout(jar, ctx);

    expect(jar.store.size).toBe(0);
    for (const name of [prod.access, prod.refresh]) {
      expect(jar.writes).toContainEqual({
        name,
        options: {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 0,
        },
      });
    }
  });

  // Bối cảnh: backend gặp lỗi 500 khi nhận yêu cầu thu hồi refresh token
  // Hành động: gọi `logout`
  // Mong đợi: vẫn gửi refresh token để thu hồi, vẫn trả 200 và xoá sạch cookie phía trình duyệt để khách thoát được
  it('revokes the refresh token and clears the cookies even if the backend fails', async () => {
    backend([500, { data: null, meta: null, error: { code: 'INTERNAL' } }]);
    const jar = new MemoryJar();
    jar.set(names.access, 'AT');
    jar.set(names.refresh, 'RT');

    const res = await logout(jar, ctx);

    expect(res.status).toBe(200);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      refreshToken: 'RT',
    });
    expect(jar.store.size).toBe(0);
  });
});

// Nhóm kiểm thử `optionalSession` (dùng cho các API như `GET /api/cart` chạy trên mọi trang):
// Khách vãng lai chưa đăng nhập là trường hợp bình thường — nếu trả 401 sẽ hiện lỗi đỏ trong Console
// (rớt điểm Lighthouse `errors-in-console`). Vì vậy chuyển thành 200 với `data: null`,
// nhưng vẫn giữ nguyên 401 `ACCESS_EXPIRED` khi access token hết hạn để client biết mà refresh.
describe('optionalSession', () => {
  // Bối cảnh: khách vãng lai chưa có bất kỳ cookie phiên nào
  // Hành động: bọc kết quả `proxy` bằng `optionalSession`
  // Mong đợi: chuyển 401 `UNAUTHENTICATED` thành 200 với `data: null` và `meta: { signedIn: false }`
  it('turns "no session at all" into an empty 200', async () => {
    backend();

    const res = optionalSession(
      await proxy(new MemoryJar(), { path: '/cart', method: 'GET' }, ctx),
    );

    expect(res).toEqual({
      status: 200,
      body: { data: null, meta: { signedIn: false }, error: null },
    });
  });

  // Bối cảnh: khách đã đăng nhập nhưng access token hết hạn (chỉ còn refresh cookie)
  // Hành động: bọc kết quả `proxy` bằng `optionalSession`
  // Mong đợi: giữ nguyên mã 401 `ACCESS_EXPIRED` để phía client kích hoạt refresh token
  it('keeps ACCESS_EXPIRED as 401 so the client refreshes', async () => {
    backend();
    const jar = new MemoryJar();
    jar.store.set(names.refresh, 'RT');

    const res = optionalSession(
      await proxy(jar, { path: '/cart', method: 'GET' }, ctx),
    );

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({ code: 'ACCESS_EXPIRED' });
  });
});

// Nhóm kiểm thử `relayPublic` cho các endpoint công khai (gửi yêu cầu báo giá, liên hệ):
// Cho phép khách vãng lai gọi kèm `X-Brand-Slug` và `X-Client-IP` (để backend giới hạn tần suất theo IP),
// đồng thời tự động gắn thêm `Authorization` nếu khách đang đăng nhập để liên kết với tài khoản.
describe('relayPublic', () => {
  // Bối cảnh: khách vãng lai (không có cookie) gửi yêu cầu báo giá
  // Hành động: gọi `relayPublic` cho `POST /quote-requests`
  // Mong đợi: trả 201, không gửi `Authorization`, nhưng vẫn gửi đủ `X-Brand-Slug` và `X-Client-IP`
  it('relays without a session', async () => {
    backend([201, { data: { id: 'q1' }, meta: null, error: null }]);

    const res = await relayPublic(
      new MemoryJar(),
      { path: '/quote-requests', method: 'POST', body: { a: 1 } },
      ctx,
    );

    expect(res.status).toBe(201);
    expect(header(calls[0], 'Authorization')).toBeNull();
    expect(header(calls[0], 'X-Brand-Slug')).toBe('petshop');
    expect(header(calls[0], 'X-Client-IP')).toBe('203.0.113.7');
  });

  // Bối cảnh: khách đang đăng nhập (có access cookie) gửi yêu cầu báo giá
  // Hành động: gọi `relayPublic`
  // Mong đợi: đính kèm thêm header `Authorization: Bearer AT` khi gửi tới backend
  it('adds the access token when the visitor is signed in', async () => {
    backend([201, { data: {}, meta: null, error: null }]);
    const jar = new MemoryJar();
    jar.store.set(names.access, 'AT');

    await relayPublic(
      jar,
      { path: '/quote-requests', method: 'POST', body: {} },
      ctx,
    );

    expect(header(calls[0], 'Authorization')).toBe('Bearer AT');
  });

  // Bối cảnh: khách gửi liên hệ quá nhanh nên backend trả về 429 `RATE_LIMIT_EXCEEDED`
  // Hành động: gọi `relayPublic` cho `POST /contact`
  // Mong đợi: trả nguyên status 429 về cho trình duyệt xử lý
  it('passes a rate-limit answer through', async () => {
    backend([
      429,
      { data: null, meta: null, error: { code: 'RATE_LIMIT_EXCEEDED' } },
    ]);

    expect(
      (
        await relayPublic(
          new MemoryJar(),
          { path: '/contact', method: 'POST', body: {} },
          ctx,
        )
      ).status,
    ).toBe(429);
  });
});

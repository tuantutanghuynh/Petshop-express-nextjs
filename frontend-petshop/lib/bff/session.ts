// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 5/11] Xem: docs/REBUILD_INDEX.md
// Logic lõi của Next.js BFF quản lý phiên đăng nhập qua cookie (unit test tại test/bff.test.ts).
// Các route handler trong app/api chỉ cần truyền `cookies()` của Next.js vào các hàm này.
//
// Lưu ý concurrency/bảo mật: refresh token chỉ dùng một lần và không có thời gian gia hạn
// (backend/services/token.service.ts). Nếu hai request gửi trùng một refresh token, backend coi
// đó là tấn công replay và thu hồi mọi phiên của khách. Vì vậy chỉ DUY NHẤT hàm `refresh()` bên
// dưới (qua POST /api/auth/refresh) được xoay vòng token, còn client phía trình duyệt xếp hàng
// tuần tự các lệnh refresh. Mọi hàm khác chỉ trả ACCESS_EXPIRED để client tự làm mới rồi gọi lại.

import { BACKEND_TIMEOUT_MS } from '../apiClient';
import { BRAND_SLUG } from '../site';
import {
  ACCESS_MAX_AGE,
  REFRESH_MAX_AGE,
  cookieNames,
  cookieOptions,
  isProduction,
  type CookieOptions,
} from './cookies';

// Giao diện tối giản để đọc/ghi cookie (dễ mock khi unit test).
// Cố tình không có `delete()`: hàm `cookies().delete()` của Next ghi Set-Cookie thiếu cờ Secure,
// khiến trình duyệt từ chối xoá cookie `__Host-` và khách vẫn đăng nhập sau khi logout. Thay vào
// đó ta dùng `expire()` với đúng thuộc tính như lúc thiết lập cookie.
export interface CookieJar {
  get(name: string): string | undefined;
  set(name: string, value: string, options: CookieOptions): void;
}

// Hết hạn một cookie bằng cách ghi giá trị rỗng kèm maxAge = 0 và đủ thuộc tính bảo mật.
function expire(jar: CookieJar, name: string): void {
  jar.set(name, '', cookieOptions(isProduction(), 0));
}

// Ngữ cảnh request từ phía client chuyển qua BFF (hiện dùng để truyền IP cho rate limit).
export type RequestContext = { clientIp?: string };

// Cấu trúc phản hồi chuẩn mà backend Express trả về và BFF chuyển tiếp.
export type Envelope = {
  data: unknown;
  meta: unknown;
  error: { code: string; message?: string; details?: unknown } | null;
};

// Kết quả trả về của các hàm BFF gồm mã trạng thái HTTP và body chuẩn Envelope.
export type BffResult = { status: number; body: Envelope };

// Tạo kết quả thành công theo định dạng Envelope.
const ok = (data: unknown, status = 200): BffResult => ({
  status,
  body: { data, meta: null, error: null },
});

// Tạo kết quả lỗi theo định dạng Envelope.
const fail = (status: number, code: string, message: string): BffResult => ({
  status,
  body: { data: null, meta: null, error: { code, message, details: null } },
});

const ACCESS_EXPIRED = () => fail(401, 'ACCESS_EXPIRED', 'Phiên đăng nhập cần làm mới');
const UNAUTHENTICATED = () => fail(401, 'UNAUTHENTICATED', 'Vui lòng đăng nhập');

// Phương thức HTTP được phép chuyển tiếp sang backend (PUT chỉ dùng cho admin: PUT /products/:id/related).
export type BackendMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

type BackendCall = {
  path: string;
  method: BackendMethod;
  body?: unknown;
  accessToken?: string;
  idempotencyKey?: string;
};

// Gửi một request tới backend Express kèm X-Internal-Secret và X-Client-IP để backend biết đây là
// thao tác khách hàng được server chuyển tiếp và áp rate limit theo từng khách
// (backend/middlewares/rateLimitKeys.ts).
async function callBackend(call: BackendCall, ctx: RequestContext): Promise<BffResult> {
  const headers = new Headers({
    Accept: 'application/json',
    'X-Brand-Slug': BRAND_SLUG,
  });

  // Giữ nguyên FormData (ví dụ ảnh đánh giá) để fetch tự đặt Content-Type multipart kèm boundary.
  const isForm = call.body instanceof FormData;
  if (call.body !== undefined && !isForm) {
    headers.set('Content-Type', 'application/json');
  }
  if (call.accessToken) {
    headers.set('Authorization', `Bearer ${call.accessToken}`);
  }
  if (call.idempotencyKey) {
    headers.set('Idempotency-Key', call.idempotencyKey);
  }

  const secret = process.env.INTERNAL_API_SECRET;
  if (secret) {
    headers.set('X-Internal-Secret', secret);
  }
  if (ctx.clientIp) {
    headers.set('X-Client-IP', ctx.clientIp);
  }

  // Backend ghi log mọi request theo mã này (backend/middlewares/requestLogger.ts) để dễ truy vết.
  // Không gắn vào các fetch có cache (lib/apiClient.ts) vì header đổi liên tục sẽ phá data cache của Next.
  const requestId = crypto.randomUUID();
  headers.set('X-Request-Id', requestId);

  let res: Response;
  try {
    res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}${call.path}`, {
      method: call.method,
      headers,
      body:
        call.body === undefined
          ? undefined
          : isForm
            ? (call.body as FormData)
            : JSON.stringify(call.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    });
  } catch (err) {
    console.error('bff: backend unreachable', { requestId, path: call.path }, err);
    return fail(502, 'BACKEND_UNAVAILABLE', 'Hệ thống đang bận, vui lòng thử lại sau ít phút');
  }

  if (res.status === 204) {
    return { status: 204, body: { data: null, meta: null, error: null } };
  }

  try {
    return { status: res.status, body: (await res.json()) as Envelope };
  } catch {
    return fail(502, 'BAD_BACKEND_RESPONSE', 'Hệ thống đang bận, vui lòng thử lại sau ít phút');
  }
}

// Lưu cặp access token và refresh token vào cookie với thời hạn tương ứng.
function saveTokens(jar: CookieJar, accessToken: string, refreshToken: string): void {
  const names = cookieNames();
  const production = isProduction();
  jar.set(names.access, accessToken, cookieOptions(production, ACCESS_MAX_AGE));
  jar.set(names.refresh, refreshToken, cookieOptions(production, REFRESH_MAX_AGE));
}

// Xoá cả hai cookie access và refresh khỏi trình duyệt.
function clearTokens(jar: CookieJar): void {
  const names = cookieNames();
  expire(jar, names.access);
  expire(jar, names.refresh);
}

type TokenPayload = {
  user?: unknown;
  accessToken?: unknown;
  refreshToken?: unknown;
};

// Luồng chung cho đăng nhập / đăng ký: lưu token vào HttpOnly cookie và chỉ trả thông tin user về trình duyệt.
async function signIn(
  jar: CookieJar,
  path: string,
  credentials: unknown,
  ctx: RequestContext,
  successStatus: number,
): Promise<BffResult> {
  const res = await callBackend({ path, method: 'POST', body: credentials }, ctx);
  if (res.status >= 400) {
    return res;
  }

  const data = (res.body.data ?? {}) as TokenPayload;
  if (typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') {
    return fail(502, 'BAD_BACKEND_RESPONSE', 'Hệ thống đang bận, vui lòng thử lại sau ít phút');
  }

  saveTokens(jar, data.accessToken, data.refreshToken);
  return ok({ user: data.user }, successStatus);
}

// Đăng nhập tài khoản khách hàng và thiết lập cookie phiên.
export function login(
  jar: CookieJar,
  credentials: unknown,
  ctx: RequestContext,
): Promise<BffResult> {
  return signIn(jar, '/auth/login', credentials, ctx, 200);
}

// Đăng ký tài khoản mới và tự động đăng nhập qua cookie phiên.
export function register(
  jar: CookieJar,
  details: unknown,
  ctx: RequestContext,
): Promise<BffResult> {
  return signIn(jar, '/auth/register', details, ctx, 201);
}

// Điểm duy nhất xoay vòng refresh token.
// Chống race condition giữa nhiều tab: nếu cookie access vẫn còn thì bỏ qua (no-op) vì tab khác
// dùng chung cookie vừa làm mới xong — xoay vòng lại sẽ đốt token mới và kích hoạt thu hồi toàn bộ phiên.
export async function refresh(jar: CookieJar, ctx: RequestContext): Promise<BffResult> {
  const names = cookieNames();
  if (jar.get(names.access)) {
    return ok({ refreshed: false });
  }

  const refreshToken = jar.get(names.refresh);
  if (!refreshToken) {
    return UNAUTHENTICATED();
  }

  const res = await callBackend(
    { path: '/auth/refresh', method: 'POST', body: { refreshToken } },
    ctx,
  );
  const data = (res.body.data ?? {}) as TokenPayload;

  if (
    res.status !== 200 ||
    typeof data.accessToken !== 'string' ||
    typeof data.refreshToken !== 'string'
  ) {
    // Lỗi 5xx do backend tạm gặp sự cố: giữ lại cookie phiên để client có thể thử lại.
    if (res.status >= 500) {
      return res;
    }
    clearTokens(jar);
    return UNAUTHENTICATED();
  }

  saveTokens(jar, data.accessToken, data.refreshToken);
  return ok({ refreshed: true });
}

// Đăng xuất: gọi backend thu hồi refresh token nếu có và luôn xoá phiên cục bộ kể cả khi backend lỗi.
export async function logout(jar: CookieJar, ctx: RequestContext): Promise<BffResult> {
  const refreshToken = jar.get(cookieNames().refresh);
  if (refreshToken) {
    await callBackend({ path: '/auth/logout', method: 'POST', body: { refreshToken } }, ctx);
  }
  clearTokens(jar);
  return ok({ loggedOut: true });
}

// Chuyển tiếp request yêu cầu đăng nhập kèm access token. Không tự refresh (xem chú thích đầu file).
export async function proxy(
  jar: CookieJar,
  call: Omit<BackendCall, 'accessToken'>,
  ctx: RequestContext,
): Promise<BffResult> {
  const names = cookieNames();
  const accessToken = jar.get(names.access);
  if (!accessToken) {
    return jar.get(names.refresh) ? ACCESS_EXPIRED() : UNAUTHENTICATED();
  }

  const res = await callBackend({ ...call, accessToken }, ctx);
  if (res.status === 401) {
    // Backend từ chối token còn trong cookie (bị thu hồi hoặc đổi secret): huỷ access cookie để client refresh.
    expire(jar, names.access);
    return jar.get(names.refresh) ? ACCESS_EXPIRED() : UNAUTHENTICATED();
  }

  return res;
}

// Dùng cho các request đọc dữ liệu chạy trên mọi trang (như số lượng giỏ hàng): khách chưa đăng nhập
// là trường hợp bình thường nên trả 200 với data: null thay vì 401 gây ồn log trên trình duyệt.
// Riêng ACCESS_EXPIRED vẫn giữ nguyên 401 để client biết cần gọi refresh.
export function optionalSession(result: BffResult): BffResult {
  if (result.status === 401 && result.body.error?.code === 'UNAUTHENTICATED') {
    return {
      status: 200,
      body: { data: null, meta: { signedIn: false }, error: null },
    };
  }
  return result;
}

// Chuyển tiếp các form công khai cho khách vãng lai (báo giá, liên hệ) kèm thương hiệu và IP khách.
// Nếu khách đang đăng nhập thì đính kèm access token để gắn với tài khoản (middleware
// optionalAuthenticate ở backend sẽ bỏ qua nếu token không hợp lệ); không bao giờ tự refresh.
export async function relayPublic(
  jar: CookieJar,
  call: Omit<BackendCall, 'accessToken'>,
  ctx: RequestContext,
): Promise<BffResult> {
  return callBackend({ ...call, accessToken: jar.get(cookieNames().access) }, ctx);
}

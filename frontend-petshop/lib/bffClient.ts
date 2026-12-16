// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Client phía trình duyệt để gọi các endpoint Next.js BFF (/api/*).
// Không bao giờ ném ngoại lệ: mọi kết quả (kể cả rớt mạng) đều trả về BffResponse để UI xử lý gọn.
//
// Lưu ý concurrency: refresh token chỉ dùng một lần (backend/services/token.service.ts), nên các
// request đồng thời gặp ACCESS_EXPIRED phải dùng chung một lượt refresh: trong cùng tab qua biến
// promise dùng chung, giữa nhiều tab qua Web Locks API khi trình duyệt hỗ trợ. Phía server cũng
// bỏ qua nếu tab khác vừa làm mới xong (lib/bff/session.ts) để tránh tốn token lần hai.

// Cấu trúc lỗi chuẩn trả về từ BFF hoặc phát sinh ở client.
export type BffError = {
  code: string;
  message?: string;
  details?: unknown;
};

// Kết quả chuẩn của mọi lời gọi BFF (thành công có data, thất bại có error).
export type BffResponse<T> =
  | { ok: true; status: number; data: T; error: null; meta?: unknown }
  | { ok: false; status: number; data: null; error: BffError };

type Options = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
};

// Dùng chung với admin client (lib/adminAuth.ts) để thống nhất thông báo lỗi hiển thị.
export const NETWORK_ERROR = {
  code: 'NETWORK_ERROR',
  message: 'Không kết nối được. Kiểm tra mạng và thử lại.',
};

export const BAD_RESPONSE = {
  code: 'BAD_RESPONSE',
  message: 'Có lỗi xảy ra, vui lòng thử lại.',
};

// Thực hiện một request fetch tới BFF và chuẩn hoá phản hồi (kể cả lỗi mạng hoặc JSON hỏng).
async function send<T>(path: string, options: Options): Promise<BffResponse<T>> {
  const headers = new Headers(options.headers);

  // Giữ nguyên FormData (ảnh đánh giá) để trình duyệt tự đặt Content-Type multipart kèm boundary.
  const isForm = options.body instanceof FormData;
  if (options.body !== undefined && !isForm) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body:
        options.body === undefined
          ? undefined
          : isForm
            ? (options.body as FormData)
            : JSON.stringify(options.body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0, data: null, error: NETWORK_ERROR };
  }

  if (res.status === 204) {
    return { ok: true, status: 204, data: null as T, error: null };
  }

  let json: { data?: T; meta?: unknown; error?: BffError | null };
  try {
    json = await res.json();
  } catch {
    return { ok: false, status: res.status, data: null, error: BAD_RESPONSE };
  }

  if (res.ok) {
    return {
      ok: true,
      status: res.status,
      data: json.data as T,
      error: null,
      ...(json.meta ? { meta: json.meta } : {}),
    };
  }

  return {
    ok: false,
    status: res.status,
    data: null,
    error: json.error ?? { code: 'UNKNOWN' },
  };
}

let refreshing: Promise<boolean> | null = null;

// Gọi POST /api/auth/refresh dưới Web Lock (nếu có) để đồng bộ việc làm mới phiên giữa các tab.
async function refreshOnce(): Promise<boolean> {
  const run = async () => (await send<unknown>('/api/auth/refresh', { method: 'POST' })).ok;
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('bff-refresh', run) : run();
}

// Export cho các trang admin (lib/adminAuth.ts): dùng chung phiên cookie nên bắt buộc đi qua cùng
// hàng đợi refresh, tránh trường hợp tab admin và tab storefront cùng tiêu một refresh token.
export function sharedRefresh(): Promise<boolean> {
  refreshing ??= refreshOnce().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

// Gọi BFF kèm cơ chế tự làm mới phiên và thử lại đúng 1 lần khi nhận ACCESS_EXPIRED.
export async function bffFetch<T>(path: string, options: Options = {}): Promise<BffResponse<T>> {
  const first = await send<T>(path, options);
  if (first.ok || first.error.code !== 'ACCESS_EXPIRED') {
    return first;
  }

  if (!(await sharedRefresh())) {
    return {
      ok: false,
      status: 401,
      data: null,
      error: { code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập lại.' },
    };
  }

  // Chỉ thử lại đúng một lần; nếu vẫn ACCESS_EXPIRED thì trả thẳng kết quả về cho caller.
  return send<T>(path, options);
}

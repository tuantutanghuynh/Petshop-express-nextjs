'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Quản lý phiên đăng nhập và gọi API quản trị phía trình duyệt qua BFF (ADR-029).
// Trước đây admin lưu token trong localStorage và gọi trực tiếp Express, khiến mọi script bị tiêm
// vào trang đều có thể đọc token quyền cao nhất. Hiện tại admin dùng chung phiên BFF với khách:
// token nằm trong cookie httpOnly và mọi lệnh gọi admin đi qua /api/admin/*
// (app/api/admin/[...path]/route.ts).
//
// Hàm authFetch cố ý giữ nguyên chữ ký cũ vì khoảng ba mươi component admin gọi nó bằng path
// backend như '/products/admin' và đọc toàn bộ envelope { data, meta, error } (meta chứa phân
// trang), nhờ đó chỉ cần thay đổi duy nhất file này.

import {
  BAD_RESPONSE,
  NETWORK_ERROR,
  bffFetch,
  sharedRefresh,
} from './bffClient';
import type { ApiEnvelope } from './types';

// Các key mà cơ chế đăng nhập localStorage cũ từng ghi. Xoá khi đăng nhập và đăng xuất
// để token phát hành trước khi chuyển đổi không còn tồn tại trên thiết bị.
const LEGACY_KEYS = ['miniecom_access_token', 'miniecom_refresh_token'];

// Dọn sạch token admin cũ lưu trong localStorage (chỉ chạy ở môi trường trình duyệt).
export function clearLegacyTokens(): void {
  if (typeof window === 'undefined') {
    return;
  }
  for (const key of LEGACY_KEYS) localStorage.removeItem(key);
}

// Đường dẫn trang đăng nhập dành cho quản trị viên.
export const ADMIN_LOGIN_PATH = '/admin/login';

// Gửi request tới BFF relay /api/admin/* với cookie cùng origin và không cache.
function send(path: string, options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);
  // Xoá Authorization từ client vì BFF relay tự gắn token từ cookie httpOnly.
  headers.delete('Authorization');

  const isForm = options.body instanceof FormData;
  if (options.body != null && !isForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`/api/admin${path}`, {
    ...options,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
}

// Đọc mã lỗi từ bản sao body JSON của response (dùng để nhận diện ACCESS_EXPIRED).
async function errorCode(res: Response): Promise<string | undefined> {
  const body = (await res.clone().json().catch(() => null)) as {
    error?: { code?: unknown };
  } | null;
  return typeof body?.error?.code === 'string' ? body.error.code : undefined;
}

// Tạo envelope lỗi theo định dạng chuẩn để các màn hình admin xử lý thống nhất.
function failure<T>(error: { code: string; message: string }): ApiEnvelope<T> {
  return {
    data: null as T,
    meta: null,
    error: { ...error, details: null },
  };
}

// Gọi API quản trị có tự động làm mới phiên: nếu cookie access hết hạn (401 ACCESS_EXPIRED),
// làm mới một lần qua hàng đợi dùng chung sharedRefresh rồi gọi lại request. Mọi lỗi 401 khác
// nghĩa là không còn phiên hợp lệ nên chuyển hướng về trang đăng nhập admin. Các lỗi còn lại
// (mất mạng, trang HTML lỗi từ gateway...) đều trả về dạng envelope để màn hình hiển thị
// error.message thay vì ném lỗi khiến giao diện kẹt ở trạng thái đang tải.
export async function authFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<ApiEnvelope<T>> {
  let res: Response;
  try {
    res = await send(path, options);
    if (
      res.status === 401 &&
      (await errorCode(res)) === 'ACCESS_EXPIRED' &&
      (await sharedRefresh())
    ) {
      res = await send(path, options);
    }
  } catch {
    return failure(NETWORK_ERROR);
  }

  // Phiên không còn hợp lệ: điều hướng về trang đăng nhập admin.
  if (res.status === 401) {
    window.location.href = ADMIN_LOGIN_PATH;
    throw new Error('Session expired');
  }

  if (res.status === 204) {
    return { data: null as T, meta: null, error: null };
  }

  try {
    const body = (await res.json()) as ApiEnvelope<T>;
    // Các màn hình quyết định theo trường `error`, nên response lỗi bắt buộc phải có `error`.
    return res.ok || body.error ? body : failure(BAD_RESPONSE);
  } catch {
    return failure(BAD_RESPONSE);
  }
}

// Kết thúc phiên quản trị trên thiết bị này kể cả khi không kết nối được backend
// (bffFetch không bao giờ ném lỗi) và xoá sạch token cũ trong localStorage.
export async function adminLogout(): Promise<void> {
  await bffFetch('/api/auth/logout', { method: 'POST' });
  clearLegacyTokens();
}

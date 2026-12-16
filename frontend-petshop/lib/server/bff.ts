// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 8/11] Xem: docs/REBUILD_INDEX.md
// Lớp kết nối giữa request API của Next.js và lõi BFF (lib/bff/session.ts).
// Import `server-only` buộc bước build báo lỗi nếu Client Component vô tình import file này,
// vì file thao tác trực tiếp với session cookie và gián tiếp dùng INTERNAL_API_SECRET qua lõi BFF.

import 'server-only';
import { cookies, headers } from 'next/headers';
import { isSameOrigin } from '../bff/origin';
import { clientIpFrom } from '../bff/clientIp';
import { securedCookieOptions } from '../bff/cookies';
import type { BffResult, CookieJar, RequestContext } from '../bff/session';
import { siteUrl } from '../site';

// Tạo bộ đọc/ghi cookie phiên cho lõi BFF, tự áp dụng cờ bảo mật cookie theo giao thức thực tế.
export async function sessionJar(): Promise<CookieJar> {
  const [store, head] = await Promise.all([cookies(), headers()]);
  const proto = head.get('x-forwarded-proto');

  return {
    get: (name) => store.get(name)?.value,
    set: (name, value, options) =>
      store.set(name, value, securedCookieOptions(options, proto)),
  };
}

// Trích xuất ngữ cảnh request hiện tại (IP của client) để chuyển tiếp về backend.
export async function requestContext(): Promise<RequestContext> {
  return { clientIp: clientIpFrom(await headers()) };
}

// Chuyển kết quả từ lõi BFF thành HTTP Response; luôn gắn Cache-Control: no-store
// để dữ liệu khách hàng không bao giờ bị cache bởi trình duyệt, CDN hay Next.js.
export function toResponse(result: BffResult): Response {
  if (result.status === 204) {
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  return Response.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

// Bộ bảo vệ CSRF cho mọi route ghi dữ liệu: trả về null nếu request hợp lệ cùng origin.
export function rejectCrossOrigin(request: Request): Response | null {
  if (isSameOrigin(request.headers.get('origin'), siteUrl())) {
    return null;
  }

  return toResponse({
    status: 403,
    body: {
      data: null,
      meta: null,
      error: {
        code: 'CROSS_ORIGIN',
        message: 'Yêu cầu không hợp lệ',
        details: null,
      },
    },
  });
}

// Đọc body JSON của request; trả về null nếu JSON bị lỗi định dạng để caller trả mã 400.
export async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// Trả về phản hồi 400 chuẩn hóa khi dữ liệu client gửi lên không hợp lệ.
export function badRequest(): Response {
  return toResponse({
    status: 400,
    body: {
      data: null,
      meta: null,
      error: {
        code: 'BAD_REQUEST',
        message: 'Dữ liệu gửi lên không hợp lệ',
        details: null,
      },
    },
  });
}

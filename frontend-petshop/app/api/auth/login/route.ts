// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// API BFF xử lý đăng nhập và thiết lập cookie phiên (/api/auth/login).
import { login } from '../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Nhận thông tin đăng nhập từ client, xác thực với backend và lưu token vào httpOnly cookie.
export async function POST(request: Request) {
  // Chặn request từ origin lạ nhằm chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  // Đọc và kiểm tra body JSON hợp lệ.
  const body = await readJson(request);
  if (body === null) {
    return badRequest();
  }

  return toResponse(
    await login(await sessionJar(), body, await requestContext()),
  );
}

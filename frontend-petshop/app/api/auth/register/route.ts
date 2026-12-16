// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// API BFF xử lý đăng ký tài khoản mới và khởi tạo cookie phiên (/api/auth/register).
import { register } from '../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Chuyển tiếp thông tin đăng ký sang backend và lưu phiên đăng nhập vào httpOnly cookie.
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
    await register(await sessionJar(), body, await requestContext()),
  );
}

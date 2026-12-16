// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// API BFF làm mới phiên đăng nhập và xoay vòng refresh token (/api/auth/refresh).
import { refresh } from '../../../../lib/bff/session';
import {
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Điểm duy nhất trên BFF dùng refresh token trong cookie để cấp cặp token mới.
export async function POST(request: Request) {
  // Chặn request từ origin lạ nhằm chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  return toResponse(
    await refresh(await sessionJar(), await requestContext()),
  );
}

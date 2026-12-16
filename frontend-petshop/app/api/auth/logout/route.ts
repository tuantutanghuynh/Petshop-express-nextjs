// API BFF xử lý đăng xuất và xóa cookie phiên (/api/auth/logout).
import { logout } from '../../../../lib/bff/session';
import {
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Thu hồi phiên đăng nhập ở backend và dọn sạch httpOnly cookie phía trình duyệt.
export async function POST(request: Request) {
  // Chặn request từ origin lạ nhằm chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  return toResponse(
    await logout(await sessionJar(), await requestContext()),
  );
}

// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF xử lý yêu cầu đặt lại mật khẩu bằng token nhận qua email.

import { relayPublic } from '../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Đặt lại mật khẩu mới bằng token từ liên kết email; chỉ chuyển tiếp 3 trường hợp lệ.
// Backend kiểm tra token (dùng 1 lần, hạn 60 phút), đăng xuất toàn bộ phiên và giới hạn tốc độ theo IP.
export async function POST(request: Request) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  // Đọc và kiểm tra body JSON trước khi lọc các trường được phép gửi đi.
  const b = (await readJson(request)) as Record<string, unknown> | null;
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }

  const body = {
    email: b.email,
    token: b.token,
    newPassword: b.newPassword,
  };

  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/auth/reset-password', method: 'POST', body },
      await requestContext(),
    ),
  );
}

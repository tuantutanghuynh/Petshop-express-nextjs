// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// API BFF xử lý yêu cầu quên mật khẩu (/api/auth/forgot-password).
import { relayPublic } from '../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Yêu cầu backend gửi email chứa liên kết đặt lại mật khẩu.
// Chỉ chuyển tiếp trường email; backend trả phản hồi giống nhau cho mọi địa chỉ để tránh dò tài khoản
// và giới hạn tần suất theo IP (10 lượt / 15 phút).
export async function POST(request: Request) {
  // Chặn request từ origin lạ nhằm chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  // Đọc body JSON và lọc chỉ lấy trường email cần thiết.
  const b = (await readJson(request)) as Record<string, unknown> | null;
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }
  const body = { email: b.email };

  // Chuyển tiếp sang endpoint công khai trên backend.
  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/auth/request-password-reset', method: 'POST', body },
      await requestContext(),
    ),
  );
}

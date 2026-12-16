// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// API BFF lấy thông tin tài khoản hiện đang đăng nhập (/api/auth/me).
import { proxy } from '../../../../lib/bff/session';
import { requestContext, sessionJar, toResponse } from '../../../../lib/server/bff';

// Trả về thông tin khách hàng đang đăng nhập ({ id, email, fullName, role }),
// hoặc mã 401 nếu là khách chưa đăng nhập.
export async function GET() {
  return toResponse(
    await proxy(
      await sessionJar(),
      { path: '/auth/me', method: 'GET' },
      await requestContext(),
    ),
  );
}

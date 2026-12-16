// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF lấy chi tiết một đơn hàng theo mã cho khách hàng đang đăng nhập.

import { proxy } from '../../../../lib/bff/session';
import { isOrderCode } from '../../../../lib/orders';
import {
  badRequest,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Lấy thông tin một đơn hàng của khách hàng (backend kiểm tra khớp cả mã đơn và user, nên đoán mã sẽ trả 404).
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;

  // Từ chối sớm nếu mã đơn hàng không đúng định dạng hợp lệ.
  if (!isOrderCode(code)) {
    return badRequest();
  }

  return toResponse(
    await proxy(
      await sessionJar(),
      { path: `/orders/${code}`, method: 'GET' },
      await requestContext(),
    ),
  );
}

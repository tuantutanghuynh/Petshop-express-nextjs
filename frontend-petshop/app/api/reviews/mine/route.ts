// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF lấy danh sách các đánh giá của khách hàng đang đăng nhập.

import { proxy } from '../../../../lib/bff/session';
import {
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Lấy toàn bộ đánh giá của khách hàng hiện tại kèm trạng thái duyệt (hiển thị cạnh từng dòng đơn hàng).
export async function GET() {
  return toResponse(
    await proxy(
      await sessionJar(),
      { path: '/reviews/mine', method: 'GET' },
      await requestContext(),
    ),
  );
}

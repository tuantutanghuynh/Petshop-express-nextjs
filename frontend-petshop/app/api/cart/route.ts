// Route BFF lấy thông tin giỏ hàng hiện tại của người dùng.

import { optionalSession, proxy } from '../../../lib/bff/session';
import { requestContext, sessionJar, toResponse } from '../../../lib/server/bff';

// Lấy giỏ hàng được nạp ở mọi trang; trả về data: null nếu khách chưa có phiên đăng nhập (xem optionalSession).
export async function GET() {
  return toResponse(
    optionalSession(
      await proxy(
        await sessionJar(),
        { path: '/cart', method: 'GET' },
        await requestContext(),
      ),
    ),
  );
}

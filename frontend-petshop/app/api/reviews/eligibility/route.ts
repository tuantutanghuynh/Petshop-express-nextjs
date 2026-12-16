// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF kiểm tra quyền gửi đánh giá sản phẩm và lấy đánh giá hiện có (nếu có) của người dùng.

import { optionalSession, proxy } from '../../../../lib/bff/session';
import { isProductId } from '../../../../lib/reviews';
import {
  badRequest,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Kiểm tra khách có được phép đánh giá sản phẩm hay không và trả về đánh giá của họ nếu đã có.
// Khách chưa đăng nhập là trường hợp bình thường trên trang sản phẩm: trả 200 với data null để tránh trình duyệt log lỗi 401.
export async function GET(request: Request) {
  const productId = new URL(request.url).searchParams.get('productId') ?? '';

  // Từ chối sớm nếu productId không đúng định dạng hợp lệ.
  if (!isProductId(productId)) {
    return badRequest();
  }

  return toResponse(
    optionalSession(
      await proxy(
        await sessionJar(),
        {
          path: `/reviews/eligibility?productId=${productId}`,
          method: 'GET',
        },
        await requestContext(),
      ),
    ),
  );
}

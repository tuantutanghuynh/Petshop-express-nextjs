// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route Handler BFF tiếp nhận yêu cầu gửi đánh giá sản phẩm từ khách hàng và chuyển tiếp về backend.
import { proxy } from '../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../lib/server/bff';

// Gửi đánh giá cho sản phẩm khách đã mua (ADR-027).
// Chỉ chuyển tiếp các trường hợp lệ đã biết; backend sẽ kiểm tra lịch sử mua hàng và giá trị từng trường.
export async function POST(request: Request) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const body = (await readJson(request)) as {
    productId?: unknown;
    rating?: unknown;
    content?: unknown;
    images?: unknown;
  } | null;

  if (body === null || typeof body !== 'object') {
    return badRequest();
  }

  const payload = {
    productId: body.productId,
    rating: body.rating,
    content: body.content,
    images: body.images,
  };

  return toResponse(
    await proxy(
      await sessionJar(),
      { path: '/reviews', method: 'POST', body: payload },
      await requestContext(),
    ),
  );
}

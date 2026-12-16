// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF cho phép khách hàng chỉnh sửa đánh giá sản phẩm của chính mình.

import { proxy } from '../../../../lib/bff/session';
import { isReviewId } from '../../../../lib/reviews';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Cập nhật đánh giá của khách hàng (backend kiểm tra đúng tác giả và đưa đánh giá quay lại hàng chờ duyệt).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const { id } = await params;
  const body = (await readJson(request)) as {
    rating?: unknown;
    content?: unknown;
    images?: unknown;
  } | null;

  // Từ chối sớm nếu mã đánh giá không hợp lệ hoặc body không phải object.
  if (!isReviewId(id) || body === null || typeof body !== 'object') {
    return badRequest();
  }

  const payload = {
    rating: body.rating,
    content: body.content,
    images: body.images,
  };

  return toResponse(
    await proxy(
      await sessionJar(),
      { path: `/reviews/${id}`, method: 'PATCH', body: payload },
      await requestContext(),
    ),
  );
}

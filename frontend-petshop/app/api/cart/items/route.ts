// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF thêm một biến thể sản phẩm vào giỏ hàng của người dùng.

import { proxy } from '../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Thêm biến thể sản phẩm vào giỏ hàng; chỉ chuyển tiếp 2 trường đã biết để backend kiểm tra hợp lệ.
export async function POST(request: Request) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const body = (await readJson(request)) as {
    variantId?: unknown;
    quantity?: unknown;
  } | null;
  if (body === null || typeof body !== 'object') {
    return badRequest();
  }

  return toResponse(
    await proxy(
      await sessionJar(),
      {
        path: '/cart/items',
        method: 'POST',
        body: { variantId: body.variantId, quantity: body.quantity },
      },
      await requestContext(),
    ),
  );
}

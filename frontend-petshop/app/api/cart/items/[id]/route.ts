// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF cập nhật số lượng hoặc xoá một sản phẩm cụ thể trong giỏ hàng theo id.

import { isCartItemId } from '../../../../../lib/cart';
import { proxy } from '../../../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../../lib/server/bff';

type Context = {
  params: Promise<{ id: string }>;
};

// Kiểm tra và tạo đường dẫn backend cho mục giỏ hàng.
// Do id được ghép thẳng vào URL backend nên phải từ chối mọi giá trị không phải id hợp lệ.
async function itemPath(context: Context): Promise<string | null> {
  const { id } = await context.params;
  return isCartItemId(id) ? `/cart/items/${id}` : null;
}

// Cập nhật số lượng của một mục trong giỏ hàng; chỉ chuyển tiếp trường quantity.
export async function PATCH(request: Request, context: Context) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const path = await itemPath(context);
  const body = (await readJson(request)) as { quantity?: unknown } | null;
  if (!path || body === null || typeof body !== 'object') {
    return badRequest();
  }

  return toResponse(
    await proxy(
      await sessionJar(),
      { path, method: 'PATCH', body: { quantity: body.quantity } },
      await requestContext(),
    ),
  );
}

// Xoá một mục khỏi giỏ hàng sau khi xác thực định dạng id hợp lệ.
export async function DELETE(request: Request, context: Context) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const path = await itemPath(context);
  if (!path) {
    return badRequest();
  }

  return toResponse(
    await proxy(
      await sessionJar(),
      { path, method: 'DELETE' },
      await requestContext(),
    ),
  );
}

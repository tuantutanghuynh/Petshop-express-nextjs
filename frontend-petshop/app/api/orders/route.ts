// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF cho danh sách đơn hàng và tạo đơn hàng mới từ giỏ hàng hiện tại.

import { proxy } from '../../../lib/bff/session';
import { parsePageParam } from '../../../lib/pagination';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../lib/server/bff';

// Quy tắc kiểm tra khóa idempotency, khớp với bộ validate header phía backend.
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;

// Lấy danh sách đơn hàng của khách hàng theo thứ tự mới nhất trước (backend tự lọc theo user đang đăng nhập).
export async function GET(request: Request) {
  const page = parsePageParam(
    new URL(request.url).searchParams.get('page') ?? undefined,
  );
  if (page === null) {
    return badRequest();
  }

  return toResponse(
    await proxy(
      await sessionJar(),
      { path: `/orders?page=${page}&pageSize=10`, method: 'GET' },
      await requestContext(),
    ),
  );
}

// Đặt đơn hàng từ giỏ hàng hiện tại; giá và tồn kho do backend quyết định, chỉ chuyển tiếp thông tin giao hàng và thanh toán.
export async function POST(request: Request) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const body = (await readJson(request)) as {
    paymentMethod?: unknown;
    shippingAddress?: unknown;
    note?: unknown;
  } | null;
  const key = request.headers.get('Idempotency-Key') ?? undefined;

  // Kiểm tra body là object hợp lệ và header Idempotency-Key (nếu có) đúng định dạng.
  if (
    body === null ||
    typeof body !== 'object' ||
    (key !== undefined && !IDEMPOTENCY_KEY.test(key))
  ) {
    return badRequest();
  }

  // Chỉ trích lọc các trường được phép của địa chỉ giao hàng và đơn hàng trước khi gửi sang backend.
  const address = (
    typeof body.shippingAddress === 'object' && body.shippingAddress !== null
      ? body.shippingAddress
      : {}
  ) as Record<string, unknown>;
  const payload = {
    paymentMethod: body.paymentMethod,
    shippingAddress: {
      fullName: address.fullName,
      phone: address.phone,
      addressLine: address.addressLine,
      city: address.city,
    },
    note: body.note,
  };

  return toResponse(
    await proxy(
      await sessionJar(),
      {
        path: '/orders',
        method: 'POST',
        body: payload,
        idempotencyKey: key,
      },
      await requestContext(),
    ),
  );
}

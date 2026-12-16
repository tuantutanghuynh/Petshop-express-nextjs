// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF tiếp nhận yêu cầu báo giá công khai từ khách truy cập (không cần tài khoản).

import { relayPublic } from '../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../lib/server/bff';

// Gửi yêu cầu báo giá từ khách truy cập. Chỉ chuyển tiếp các trường hợp lệ;
// backend sẽ kiểm tra dữ liệu, tính lại giá và giới hạn tần suất theo IP (10 lượt / 15 phút).
export async function POST(request: Request) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const b = (await readJson(request)) as Record<string, unknown> | null;
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }

  // Giới hạn tối đa 50 dòng sản phẩm và chỉ giữ lại variantId cùng số lượng.
  const items = Array.isArray(b.items)
    ? b.items.slice(0, 50).map((i) => ({
        variantId: (i as { variantId?: unknown }).variantId,
        quantity: (i as { quantity?: unknown }).quantity,
      }))
    : [];

  // Chỉ lấy các trường đã biết (bao gồm honeypot website_url) trước khi chuyển tiếp.
  const body = {
    customerName: b.customerName,
    phone: b.phone,
    address: b.address,
    email: b.email,
    note: b.note,
    website_url: b.website_url,
    items,
  };

  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/quote-requests', method: 'POST', body },
      await requestContext(),
    ),
  );
}

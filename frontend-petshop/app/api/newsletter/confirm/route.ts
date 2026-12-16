// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF xác nhận đăng ký nhận bản tin qua token gửi trong email.

import { relayPublic } from '../../../../lib/bff/session';
import { tokenBody } from '../../../../lib/newsletter';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Được gọi từ liên kết xác nhận trong email (/xac-nhan-dang-ky); chỉ chuyển tiếp token.
export async function POST(request: Request) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const b = await readJson(request);
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }

  const body = tokenBody(b as Record<string, unknown>);

  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/newsletter/confirm', method: 'POST', body },
      await requestContext(),
    ),
  );
}

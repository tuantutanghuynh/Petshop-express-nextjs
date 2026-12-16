// Route BFF xử lý đăng ký nhận bản tin từ biểu mẫu ở chân trang.

import { relayPublic } from '../../../../lib/bff/session';
import { subscribeBody } from '../../../../lib/newsletter';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Xử lý đăng ký bản tin ở footer. Backend luôn trả về phản hồi giống nhau cho mọi email
// và giới hạn 5 lượt / 15 phút theo IP khách (chuyển qua header X-Client-IP của relayPublic).
export async function POST(request: Request) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const b = await readJson(request);
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }

  const body = subscribeBody(b as Record<string, unknown>);

  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/newsletter/subscribe', method: 'POST', body },
      await requestContext(),
    ),
  );
}

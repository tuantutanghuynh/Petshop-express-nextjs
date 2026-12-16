// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF chuyển tiếp biểu mẫu liên hệ từ khách truy cập tới backend.

import { relayPublic } from '../../../lib/bff/session';
import {
  badRequest,
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../lib/server/bff';

// Gửi tin nhắn liên hệ từ khách truy cập.
// Backend yêu cầu name, email, message, kiểm tra trường honeypot website_url và giới hạn 5 tin / 15 phút theo IP.
export async function POST(request: Request) {
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  const b = (await readJson(request)) as Record<string, unknown> | null;
  if (b === null || typeof b !== 'object') {
    return badRequest();
  }

  // Chỉ trích xuất các trường hợp lệ của form liên hệ và trường honeypot chống bot.
  const body = {
    name: b.name,
    email: b.email,
    phone: b.phone,
    subject: b.subject,
    message: b.message,
    website_url: b.website_url,
  };

  return toResponse(
    await relayPublic(
      await sessionJar(),
      { path: '/contact', method: 'POST', body },
      await requestContext(),
    ),
  );
}

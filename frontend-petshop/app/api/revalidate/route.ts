// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF cho phép trang quản trị làm mới (revalidate) cache Next.js theo danh sách tag.

import { revalidateTag } from 'next/cache';
import { cookieNames } from '../../../lib/bff/cookies';
import { authorizeRevalidate } from '../../../lib/bff/revalidate';
import {
  readJson,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../lib/server/bff';

// Được gọi từ các trang quản trị ngay sau khi lưu dữ liệu.
// Dùng { expire: 0 } để lượt truy cập tiếp theo nhận dữ liệu mới ngay thay vì thêm một lượt xem cũ.
// Access token của admin luôn lấy từ session cookie (ADR-029), không bao giờ đọc từ request header.
export async function POST(request: Request) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  // Lấy access token từ session cookie để xác thực quyền revalidate với backend.
  const accessToken = (await sessionJar()).get(cookieNames().access);
  const authorization = accessToken ? `Bearer ${accessToken}` : null;
  const decision = await authorizeRevalidate(
    authorization,
    await readJson(request),
    await requestContext(),
  );

  if (!decision.ok) {
    return toResponse({
      status: decision.status,
      body: {
        data: null,
        meta: null,
        error: {
          code: decision.code,
          message: 'Không làm mới được',
          details: null,
        },
      },
    });
  }

  // Xoá hiệu lực cache ngay lập tức cho từng tag đã được cấp phép.
  for (const tag of decision.tags)
    revalidateTag(tag, { expire: 0 });

  return toResponse({
    status: 200,
    body: {
      data: { revalidated: decision.tags },
      meta: null,
      error: null,
    },
  });
}

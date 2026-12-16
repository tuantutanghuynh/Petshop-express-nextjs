// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 2/10] Xem: docs/REBUILD_INDEX.md
// Quản lý vòng đời refresh token: cấp mới, xoay vòng (rotation) và thu hồi (revocation).
// Khác với access token, refresh token được lưu hash trong DB để có thể huỷ phiên thực sự và
// hỗ trợ phát hiện tái sử dụng token bị đánh cắp (reuse detection).

import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from './prisma';

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày

// Băm token thô bằng SHA-256 trước khi lưu hoặc truy vấn DB để bản dump DB bị lộ không thể dùng
// lại làm phiên hợp lệ. SHA-256 là đủ an toàn (không cần bcrypt như mật khẩu) vì token gồm 80 ký
// tự hex ngẫu nhiên mật mã học, không thể dò vét brute-force.
function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// Cấp refresh token mới cho người dùng, lưu bản hash với hạn 7 ngày và trả về token thô duy nhất
// một lần cho client. Dùng chuỗi ngẫu nhiên opaque (`crypto.randomBytes`) thay vì JWT vì token
// không chứa claims, ngắn gọn và dễ thu hồi chỉ bằng một lần cập nhật bản ghi.
export async function issueRefreshToken(
  userId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<string> {
  const rawToken = crypto.randomBytes(40).toString('hex');

  await db.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    },
  });

  return rawToken;
}

// Đổi một refresh token hợp lệ lấy token mới, trả về `{ userId, rawToken }` hoặc `null` nếu từ chối.
// Bảo mật & concurrency:
// - Cố ý tìm token kể cả khi đã bị thu hồi để phát hiện replay: nếu token đã thu hồi bị dùng lại,
//   hệ thống thu hồi ngay toàn bộ phiên đang hoạt động của user và buộc đăng nhập lại.
// - Toàn bộ quá trình chạy trong một transaction sau khi khoá dòng User (`lockUser`) để mọi thao
//   tác xoay vòng của cùng một tài khoản diễn ra tuần tự, tránh race condition khi replay xen vào
//   giữa bước thu hồi token cũ và bước cấp token mới.
export async function rotateRefreshToken(
  rawToken: string,
): Promise<{ userId: string; rawToken: string } | null> {
  const tokenHash = hashToken(rawToken);

  const record = await prisma.refreshToken.findFirst({
    where: { tokenHash },
  });

  if (!record) {
    return null;
  }

  const { id, userId } = record;

  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);

    // Đánh dấu dùng token bằng cập nhật có điều kiện để chắc chắn chính lệnh gọi này là bên sử dụng.
    // Bản ghi đọc ở trên chỉ là snapshot; không khớp dòng nào nghĩa là token đã bị dùng hoặc hết hạn.
    const { count } = await tx.refreshToken.updateMany({
      where: {
        id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });

    if (count !== 1) {
      // Nếu token đã bị thu hồi trước đó (dấu hiệu bị tái sử dụng), thu hồi sạch mọi phiên của user.
      const spent = await tx.refreshToken.count({
        where: {
          id,
          revokedAt: { not: null },
        },
      });

      if (spent > 0) {
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return null;
    }

    return {
      userId,
      rawToken: await issueRefreshToken(userId, tx),
    };
  });
}

// Khoá dòng User để tuần tự hoá mọi thao tác thay đổi token của cùng một tài khoản đến hết transaction.
// Dùng `FOR NO KEY UPDATE` thay vì `FOR UPDATE` để các thao tác khác chỉ tham chiếu user (như đặt đơn) không bị chặn.
export async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
}

// Đánh dấu thu hồi một refresh token duy nhất khi người dùng đăng xuất.
// Lọc `revokedAt: null` để gọi lại nhiều lần vẫn an toàn mà không ghi đè mốc thời gian kết thúc phiên;
// bỏ qua im lặng nếu không khớp bản ghi nào để tránh lộ việc token giả có từng tồn tại hay không.
export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const tokenHash = hashToken(rawToken);

  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export default {
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
};

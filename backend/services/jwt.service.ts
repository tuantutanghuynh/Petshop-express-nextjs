// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 1/10] Xem: docs/REBUILD_INDEX.md
// Ký và xác thực JWT access token cho người dùng đã đăng nhập.
// Cố định thuật toán HS256 ở cả hai chiều ký và xác thực để token không thể tự chọn thuật toán kiểm tra.

import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { jwtAccessSecret } from '../config/env';

export type AccessPayload = {
  sub: string;
  role: string;
};

// Chỉ định rõ thuật toán ở cả lúc ký và xác thực để tránh tấn công đổi thuật toán (algorithm confusion)
const ALGORITHM = 'HS256';
const ACCESS_TOKEN_TTL: SignOptions['expiresIn'] = '15m';

// Ký payload ({ sub, role }) thành access token có hiệu lực 15 phút.
// TTL ngắn vì JWT không trạng thái không thể thu hồi sau khi cấp; phiên đăng nhập dài hạn
// được xử lý bằng cơ chế xoay vòng refresh token trong token.service. Gắn sẵn role vào payload
// giúp middleware requireRole phân quyền mà không cần truy vấn DB.
export function signAccessToken(payload: AccessPayload): string {
  if (!jwtAccessSecret) {
    throw new Error('Thiếu JWT_ACCESS_SECRET');
  }

  return jwt.sign(payload, jwtAccessSecret, {
    expiresIn: ACCESS_TOKEN_TTL,
    algorithm: ALGORITHM,
  });
}

// Xác thực chữ ký cùng thời hạn của access token và trả về payload đã giải mã.
// Cố ý không bắt lỗi tại đây: jsonwebtoken sẽ ném TokenExpiredError hoặc JsonWebTokenError,
// để middlewares/authenticate quy cả hai về cùng mã 401 (client không phân biệt được token hết hạn hay giả mạo).
// Caller bắt buộc phải bọc hàm này trong try/catch.
export function verifyAccessToken(token: string): JwtPayload {
  if (!jwtAccessSecret) {
    throw new Error('Thiếu JWT_ACCESS_SECRET');
  }

  return jwt.verify(token, jwtAccessSecret, {
    algorithms: [ALGORITHM],
  }) as JwtPayload;
}

export default {
  signAccessToken,
  verifyAccessToken,
};

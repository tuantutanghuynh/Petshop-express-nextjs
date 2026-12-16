// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 4/10] Xem: docs/REBUILD_INDEX.md
// Middleware xác thực bắt buộc cho mọi endpoint yêu cầu người dùng đăng nhập.
// Xác minh JWT access token và gắn danh tính người gọi vào `req.user` cho các middleware/controller sau.

import type { Request, Response, NextFunction } from 'express';
import ApiError from '../utils/ApiError';
import { verifyAccessToken } from '../services/jwt.service';

// Đọc header `Authorization: Bearer <token>`, xác thực chữ ký cùng hạn dùng rồi gắn `{ id, role }` vào `req.user`.
// Thiếu header, sai scheme, chữ ký bị sửa hay token hết hạn đều trả cùng mã 401 `UNAUTHENTICATED`
// để kẻ tấn công không phân biệt được nguyên nhân lỗi; đồng thời `authFetch` phía frontend dựa đúng vào 401
// để tự động refresh token (trả 403 sẽ làm hỏng cơ chế auto-refresh).
export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(new ApiError(401, 'UNAUTHENTICATED', 'Missing access token'));
  }

  try {
    // `payload.sub` chứa user id theo chuẩn JWT registered claim (subject).
    const payload = verifyAccessToken(token) as { sub: string; role: string };
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new ApiError(401, 'UNAUTHENTICATED', 'Access token is invalid or expired'));
  }
}

export default authenticate;

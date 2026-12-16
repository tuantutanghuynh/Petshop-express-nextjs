// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 5/10] Xem: docs/REBUILD_INDEX.md
// Middleware xác thực tùy chọn: nhận diện người dùng nếu họ đang đăng nhập và không chặn bất kỳ ai.

import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../services/jwt.service';

// Khác với `authenticate`, middleware này không bao giờ trả 401: thiếu token, token hỏng hay hết hạn
// đều đi tiếp với `req.user` để trống. Dùng cho endpoint công khai như gửi yêu cầu tư vấn (khách vãng lai
// vẫn gửi được, còn người đang đăng nhập sẽ tự gắn yêu cầu vào tài khoản để xem lại ở trang cá nhân).
// Cố ý nuốt lỗi token để token hết hạn không làm hỏng thao tác của khách hàng không cần đăng nhập.
export function optionalAuthenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme === 'Bearer' && token) {
    try {
      const payload = verifyAccessToken(token) as { sub: string; role: string };
      req.user = { id: payload.sub, role: payload.role };
    } catch {
      // Token hỏng hoặc hết hạn -> coi như khách vãng lai.
    }
  }

  next();
}

export default optionalAuthenticate;

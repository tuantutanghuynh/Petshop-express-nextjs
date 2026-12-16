// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 12/18] Xem: docs/REBUILD_INDEX.md
// Xác định khóa bucket, hạn mức và ngoại lệ cho rate limiter toàn cục của API.
// Không thể chỉ đếm theo IP vì Next.js SSR gửi nhiều lượt xem từ một IP duy nhất
// và mạng di động 4G dùng chung IP (carrier-NAT) cho hàng nghìn người dùng.

import crypto from 'crypto';
import net from 'net';
import type { Request } from 'express';
import type { JwtPayload } from 'jsonwebtoken';
import { ipKeyGenerator } from 'express-rate-limit';
import { internalApiSecret } from '../config/env';
import { ADMIN_API_RATE_LIMIT, API_RATE_LIMIT } from '../constants/rateLimit';
import { verifyAccessToken } from '../services/jwt.service';

const verifiedTokens = new WeakMap<Request, JwtPayload | null>();

// Giải mã và xác thực Bearer token một lần rồi lưu cache theo request.
// Cả hàm tạo khóa lẫn hàm tính hạn mức đều cần payload, nên tránh verify JWT hai lần.
function bearerPayload(req: Request): JwtPayload | null {
  if (verifiedTokens.has(req)) {
    return verifiedTokens.get(req) ?? null;
  }

  const [scheme, token] = (req.headers.authorization || '').split(' ');
  let payload: JwtPayload | null = null;

  if (scheme === 'Bearer' && token) {
    try {
      payload = verifyAccessToken(token);
    } catch {
      // Token không hợp lệ: xử lý tương đương request ẩn danh
      payload = null;
    }
  }

  verifiedTokens.set(req, payload);
  return payload;
}

// Trả về khóa rate limit: dùng user id nếu có access token ĐÃ XÁC THỰC, ngược lại dùng IP.
// Token giả/hết hạn/ngẫu nhiên buộc phải rơi về IP để tránh kẻ tấn công tạo vô hạn bucket mới.
// Địa chỉ IPv6 được gom theo subnet /56 (qua ipKeyGenerator) để tránh xoay IP né giới hạn.
export function apiRateLimitKey(req: Request): string {
  const sub = bearerPayload(req)?.sub;
  if (typeof sub === 'string' && sub) {
    return `user:${sub}`;
  }

  return ipBucket(req);
}

// Hạn mức request mỗi cửa sổ thời gian (ADR-019): admin đã xác thực có hạn mức cao hơn
// để nhập sản phẩm hàng loạt; các đối tượng còn lại dùng hạn mức chuẩn.
// Role đọc từ token giống requireRole nên admin bị hạ quyền giữ hạn mức này tối đa 15 phút.
export function apiRateLimitFor(req: Request): number {
  return bearerPayload(req)?.role === 'admin' ? ADMIN_API_RATE_LIMIT : API_RATE_LIMIT;
}

// Lấy IP thật của khách. Mặc định dùng req.ip (đã tin cậy proxy trong app.ts).
// Khi Next.js BFF chuyển tiếp thao tác của khách (login, giỏ hàng, thanh toán), IP khách
// được gửi qua X-Client-IP — chỉ tin cậy khi đi kèm X-Internal-Secret đúng và là IP hợp lệ
// để ngăn kẻ tấn công giả mạo IP mới trên mỗi request.
export function clientIp(req: Request): string {
  const forwarded = req.get('X-Client-IP');
  if (forwarded && net.isIP(forwarded) && isTrustedServerRequest(req)) {
    return forwarded;
  }

  return req.ip ?? '';
}

// Tạo khóa bucket theo IP (gom IPv6 theo subnet /56).
export function ipBucket(req: Request): string {
  return `ip:${ipKeyGenerator(clientIp(req))}`;
}

// Miễn rate limit toàn cục cho request render trang từ server Next.js (có secret, không có X-Client-IP).
// Request mang X-Client-IP là thao tác của khách do BFF chuyển tiếp nên vẫn bị tính hạn mức.
export function isServerRenderRequest(req: Request): boolean {
  return !req.get('X-Client-IP') && isTrustedServerRequest(req);
}

// Chỉ trả về true cho lệnh gọi server-to-server từ Next.js gửi đúng `X-Internal-Secret`.
// Secret này tuyệt đối không lộ ra trình duyệt (không dùng prefix NEXT_PUBLIC_ bên Next.js).
// Nếu chưa cấu hình secret thì luôn trả false; so sánh bằng timingSafeEqual chống dò theo thời gian.
export function isTrustedServerRequest(req: Request): boolean {
  if (!internalApiSecret) {
    return false;
  }

  const sent = req.get('X-Internal-Secret');
  if (!sent) {
    return false;
  }

  const digest = (v: string) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(digest(sent), digest(internalApiSecret));
}

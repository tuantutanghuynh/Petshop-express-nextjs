// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 11/18] Xem: docs/REBUILD_INDEX.md
// Middleware ghi một dòng log cho mỗi HTTP request và gắn mã X-Request-Id để truy vết.
// Bắt buộc mount đầu tiên trong app.ts để log cả các request bị chặn sớm (429 rate limit, CORS).

import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import pinoHttp from 'pino-http';
import { logger } from '../utils/logger';

// Chỉ chấp nhận x-request-id dạng chuỗi an toàn (từ Next.js BFF) để đồng bộ log hai đầu;
// giá trị lạ (chứa xuống dòng, quá dài...) sẽ bị thay bằng UUID mới tránh phá vỡ cấu trúc log.
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;

// Lấy hoặc sinh mới mã định danh cho request và trả lại qua header X-Request-Id.
function requestId(req: IncomingMessage, res: ServerResponse): string {
  const sent = req.headers['x-request-id'];
  const id = typeof sent === 'string' && REQUEST_ID.test(sent) ? sent : crypto.randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

// Bỏ qua các request kiểm tra sức khoẻ định kỳ (/health) để không làm loãng log thật.
const isHealthProbe = (req: IncomingMessage) =>
  req.url === '/health' || (req.url ?? '').startsWith('/health/');

type LoggedReq = {
  id: string;
  method: string;
  url: string;
};

// Middleware pino-http chuẩn hoá mức log, gắn userId và ẩn thông tin nhạy cảm khi ghi log.
export const requestLogger = pinoHttp({
  logger,
  genReqId: requestId,
  quietReqLogger: true,
  autoLogging: { ignore: isHealthProbe },
  customLogLevel: (_req, res, err) => (
    err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'
  ),
  // Đính kèm userId nếu route đã chạy qua middleware authenticate
  customProps: (req) => {
    const user = (req as IncomingMessage & { user?: { id?: string } }).user;
    return user?.id ? { userId: user.id } : {};
  },
  serializers: {
    // Chỉ log phần path, cắt bỏ query string (có thể chứa số điện thoại tìm kiếm); không log header/body
    req: (req: LoggedReq) => ({
      id: req.id,
      method: req.method,
      path: req.url.split('?')[0],
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
  },
});

export default requestLogger;

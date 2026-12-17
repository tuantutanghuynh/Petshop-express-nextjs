// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 16/18] Xem: docs/REBUILD_INDEX.md
// Khởi tạo và cấu hình ứng dụng Express: các lớp bảo mật, parse body, routes API và chuỗi xử lý lỗi.
// Lưu ý: thứ tự đăng ký middleware trong file này rất quan trọng — mỗi request đi qua lần lượt từ trên xuống.

import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import cors from 'cors';
import type { CorsOptions } from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import routes from './routes';
import notFound from './middlewares/notFound';
import errorHandler from './middlewares/errorHandler';
import {
  apiRateLimitFor,
  apiRateLimitKey,
  isServerRenderRequest,
} from './middlewares/rateLimitKeys';
import requestLogger from './middlewares/requestLogger';
import { API_RATE_LIMIT_WINDOW_MS } from './constants/rateLimit';
import prisma from './services/prisma';
import ApiError from './utils/ApiError';
import asyncHandler from './utils/asyncHandler';
import { isShuttingDown } from './utils/lifecycle';

const app = express();

// ---- [Giai đoạn 1 — Khung Express] Lớp bảo mật, logging, CORS & rate limit nền tảng ----
// Tin tưởng 1 lớp reverse proxy phía trước (Render, Vercel) để `req.ip` lấy đúng IP thật của client
// từ `X-Forwarded-For`. Nếu không bật, mọi request trên production đều mang cùng IP của proxy và
// sẽ bị gộp vào chung một bucket rate limit.
app.set('trust proxy', 1);

// Đặt đầu tiên để mọi request đều được ghi log kèm request id, kể cả request bị rate limiter
// hoặc CORS chặn sớm (middlewares/requestLogger.ts).
app.use(requestLogger);

// Nén Gzip giúp giảm dung lượng phản hồi API.
app.use(compression());

// Thiết lập các security header tiêu chuẩn (HSTS, X-Frame-Options...). Nới lỏng
// Cross-Origin-Resource-Policy sang `cross-origin` để frontend khác origin vẫn tải được file từ `/uploads`.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }),
);

// Danh sách origin được phép gọi API, đọc từ `FRONTEND_URLS` (ngăn cách bằng dấu phẩy).
// Mặc định là http://localhost:3000 (frontend-petshop).
const allowedOrigins = (process.env.FRONTEND_URLS || 'http://localhost:3000')
  .split(',')
  .map((o) => o.trim());

// Regex tuỳ chọn cho preview deployment trên Vercel, ví dụ:
//   FRONTEND_ORIGIN_PATTERN=^https://tupetshop-[a-z0-9-]+-<team-slug>\.vercel\.app$
// Cảnh báo bảo mật: không được mở rộng cho mọi `*.vercel.app` vì khi bật `credentials: true`,
// một trang lạ trên Vercel có thể gọi API bằng phiên đăng nhập của admin. Ngay cả pattern có team slug
// vẫn có rủi ro trên domain dùng chung; nên ưu tiên liệt kê URL cụ thể trong `FRONTEND_URLS` và chỉ
// dùng pattern khi test preview ngắn hạn (bỏ trống = chặn mọi preview).
const previewPattern = process.env.FRONTEND_ORIGIN_PATTERN
  ? new RegExp(process.env.FRONTEND_ORIGIN_PATTERN)
  : null;

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Request không có header Origin (curl, Postman, server-to-server, Next.js SSR) được phép đi qua.
    if (!origin || allowedOrigins.includes(origin) || previewPattern?.test(origin)) {
      return callback(null, true);
    }

    // Trả về `false` thay vì Error để server phản hồi bình thường nhưng không gửi CORS header
    // (trình duyệt sẽ tự chặn đọc response), tránh việc errorHandler biến mọi origin lạ thành lỗi 500.
    callback(null, false);
  },
  credentials: true,
};

app.use(cors(corsOptions));

// Giới hạn tần suất chung cho toàn bộ API nhằm chống scraping và client gọi quá tải:
// 100 request / 15 phút cho người dùng thường, 1 000 cho admin token hợp lệ để nhập liệu hàng loạt
// (constants/rateLimit.ts, ADR-019). Phân bucket theo user đã đăng nhập hoặc IP, bỏ qua các request
// SSR từ server Next.js (middlewares/rateLimitKeys.ts). Các endpoint nhạy cảm như `/contact` và
// `/quote-requests` có gắn thêm limiter riêng chặt hơn theo IP ở file route tương ứng.
const apiLimiter = rateLimit({
  windowMs: API_RATE_LIMIT_WINDOW_MS,
  limit: apiRateLimitFor,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: apiRateLimitKey,
  skip: isServerRenderRequest,
  handler: (_req, _res, next) =>
    next(
      new ApiError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Bạn thao tác quá nhanh. Vui lòng thử lại sau 15 phút.',
      ),
    ),
});

app.use('/api/', apiLimiter);

// Ngăn công cụ tìm kiếm index trực tiếp các phản hồi JSON của API.
app.use('/api', (_req: Request, res: Response, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// ---- [Giai đoạn 1 + mở rộng 6A/6D] Parse body request ----
// [Giai đoạn 6A/6D] Bài viết blog và chiến dịch newsletter có thể chứa ảnh base64 từ rich text
// editor nên cho phép tối đa 10MB và phải đăng ký trước parser chung 256KB (viết từ Giai đoạn 1).
app.use(['/api/v1/blog', '/api/v1/newsletter/campaigns'], express.json({ limit: '10mb' }));
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));

// Express 5 để `req.body` là undefined khi request không có body hoặc sai content-type,
// dễ gây lỗi 500 khi destructuring. Gán mặc định `{}` để các route xử lý bình thường.
app.use((req: Request, _res: Response, next) => {
  req.body ??= {};
  next();
});

app.use(cookieParser());

// ---- [Giai đoạn 1 — Khung Express] Health probes (Liveness & Readiness) ----
// Liveness probe cho nền tảng hosting, đặt trước lớp xác thực để kiểm tra uptime không cần token.
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Readiness probe: trả 503 ngay khi server bắt đầu tắt (ngừng nhận traffic mới) hoặc khi DB lỗi.
// Không ném lại lỗi và không trả chi tiết lỗi DB ra ngoài.
app.get(
  '/health/ready',
  asyncHandler(async (_req: Request, res: Response) => {
    if (isShuttingDown()) {
      res.status(503).json({ status: 'shutting-down' });
      return;
    }

    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'db-unavailable' });
    }
  }),
);

// ---- [Giai đoạn 3 — Upload cũ (Legacy Static)] ----
// Phục vụ các ảnh upload cũ (trước khi chuyển sang Cloudinary).
// BẮT BUỘC đặt trước `notFound`, nếu không toàn bộ ảnh cũ sẽ bị trả 404.
// Gắn CSP sandbox để file tĩnh (như SVG/HTML) không thể thực thi script khi mở trực tiếp.
app.use(
  '/uploads',
  (_req: Request, res: Response, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    next();
  },
  express.static(path.join(__dirname, 'public', 'uploads'), { index: false }),
);

// ---- [Giai đoạn 1 — Khung Express] Gắn API router & chuỗi bắt lỗi cuối cùng ----
// Đăng ký API chính và 2 middleware kết thúc chuỗi xử lý:
// `notFound` chuyển mọi URL không khớp thành lỗi 404, `errorHandler` chuẩn hoá response lỗi.
// Cả hai phải luôn nằm cuối cùng và giữ đúng thứ tự này.
app.use('/api/v1', routes);
app.use(notFound);
app.use(errorHandler);

export default app;

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 1/18] Xem: docs/REBUILD_INDEX.md
// Cổng tập trung đọc và kiểm tra biến môi trường (.env) cho toàn bộ backend.
// Chỉ `port` có giá trị mặc định; các bí mật (DB URL, JWT secret...) cố tình không đặt fallback
// để tránh server khởi động ngầm với cấu hình thiếu an toàn.

import dotenv from 'dotenv';

dotenv.config();

// Kiểu cấu hình môi trường cốt lõi export mặc định của module.
export interface EnvConfig {
  port: string | number;
  databaseUrl: string | undefined;
  dbPoolMax: number;
  jwtAccessSecret: string | undefined;
  cloudinary: {
    cloudName: string | undefined;
    apiKey: string | undefined;
    apiSecret: string | undefined;
  };
}

// ---- [Giai đoạn 1 — Khung Express & DB] Biến hạ tầng cơ bản ----
export const port: string | number = process.env.PORT || 4000;
export const databaseUrl: string | undefined = process.env.DATABASE_URL;

// Số kết nối tối đa mỗi process backend được mở tới DB (tổng kết nối = số instance × giá trị này).
export const dbPoolMax: number = Number(process.env.DB_POOL_MAX) || 10;

// ---- [Giai đoạn 2 — Auth] Khóa bí mật ký Access Token JWT ----
export const jwtAccessSecret: string | undefined = process.env.JWT_ACCESS_SECRET;

// [Giai đoạn 1 / 8 — BFF & SSR] Bí mật dùng chung riêng với server Next.js để request SSR được miễn giới hạn rate limit của API.
export const internalApiSecret: string | undefined = process.env.INTERNAL_API_SECRET || undefined;

// ---- [Giai đoạn 3 — Upload Ảnh] Thông số tài khoản Cloudinary ----
export const cloudinary = {
  cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  apiKey: process.env.CLOUDINARY_API_KEY,
  apiSecret: process.env.CLOUDINARY_API_SECRET,
};

// Không đặt NODE_ENV thì mặc định coi là development (tương tự quy ước của Express).
const nodeEnv = process.env.NODE_ENV || 'development';
export const isProduction: boolean = nodeEnv === 'production';
export const isDevelopment: boolean = nodeEnv === 'development';

// Mức log thấp nhất được ghi nhận (pino: trace, debug, info, warn, error, fatal).
export const logLevel: string = process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug');

// ---- [Giai đoạn 2 — Email SMTP cho quên mật khẩu & xác nhận bản tin] ----
// Domain gốc của storefront dùng để tạo link trong email (như đặt lại mật khẩu).
// Development mặc định trỏ về Next.js local; production bắt buộc khai báo trong assertProductionConfig.
export const siteUrl: string = (process.env.PUBLIC_SITE_URL || 'http://localhost:3000').replace(
  /\/+$/,
  '',
);

// Cấu hình SMTP gửi email giao dịch (đơn hàng, đặt lại mật khẩu).
// Nếu thiếu host ở môi trường development, email sẽ được in ra console thay vì gửi thật.
export const smtp = {
  host: process.env.SMTP_HOST || undefined,
  port: Number(process.env.SMTP_PORT) || 587,
  user: process.env.SMTP_USER || undefined,
  pass: process.env.SMTP_PASS || undefined,
  from: process.env.MAIL_FROM || undefined,
};

// ---- [Giai đoạn 6D — Bản tin Email (Brevo SMTP riêng)] ----
// Chiến dịch newsletter dùng SMTP riêng (Brevo) để mail gửi hàng loạt không ảnh hưởng uy tín
// của mail đơn hàng và đặt lại mật khẩu (ADR-025). Mặc định theo gói miễn phí của Brevo (300/ngày).
const DEFAULT_NEWSLETTER_DAILY_LIMIT = 300;
const MAX_NEWSLETTER_DAILY_LIMIT = 100_000;
const DEFAULT_NEWSLETTER_BATCH_SIZE = 20;
const MAX_NEWSLETTER_BATCH_SIZE = 200;

// Chuyển chuỗi cấu hình thành số nguyên dương trong khoảng [1, max]; nếu không hợp lệ thì dùng fallback.
function positiveInt(raw: string | undefined, fallback: number, max: number): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
}

// Cấu hình đầy đủ cho hệ thống gửi email chiến dịch newsletter.
export type NewsletterMailConfig = {
  host: string | undefined;
  port: number;
  user: string | undefined;
  pass: string | undefined;
  from: string | undefined;
  replyTo: string | undefined;
  dailyLimit: number;
  batchSize: number;
  // Origin công khai của API, dùng tạo link huỷ đăng ký 1 chạm trong header List-Unsubscribe.
  publicApiUrl: string | undefined;
};

// Đọc và chuẩn hoá cấu hình SMTP cho newsletter từ đối tượng biến môi trường.
export function parseNewsletterMail(env: NodeJS.ProcessEnv): NewsletterMailConfig {
  return {
    host: env.NEWSLETTER_SMTP_HOST || undefined,
    port: Number(env.NEWSLETTER_SMTP_PORT) || 587,
    user: env.NEWSLETTER_SMTP_USER || undefined,
    pass: env.NEWSLETTER_SMTP_PASS || undefined,
    from: env.NEWSLETTER_MAIL_FROM || undefined,
    replyTo: env.NEWSLETTER_REPLY_TO || undefined,
    dailyLimit: positiveInt(
      env.NEWSLETTER_DAILY_LIMIT,
      DEFAULT_NEWSLETTER_DAILY_LIMIT,
      MAX_NEWSLETTER_DAILY_LIMIT,
    ),
    batchSize: positiveInt(
      env.NEWSLETTER_BATCH_SIZE,
      DEFAULT_NEWSLETTER_BATCH_SIZE,
      MAX_NEWSLETTER_BATCH_SIZE,
    ),
    publicApiUrl: env.PUBLIC_API_URL ? env.PUBLIC_API_URL.replace(/\/+$/, '') : undefined,
  };
}

export const newsletterMail: NewsletterMailConfig = parseNewsletterMail(process.env);

// ---- [Giai đoạn 13 — Hardening Production] Kiểm tra đủ biến và độ dài bí mật trước khi mở cổng ----
const PRODUCTION_REQUIRED = [
  // Biến cho email (đặt lại mật khẩu, newsletter) và các đường dẫn bên trong email.
  'PUBLIC_SITE_URL',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_FROM',
  // Biến hạ tầng cốt lõi: thiếu sẽ làm lỗi DB, đăng nhập 500, gộp chung rate-limit SSR,
  // CORS chỉ cho localhost hoặc upload ảnh lỗi 500.
  'DATABASE_URL',
  'JWT_ACCESS_SECRET',
  'INTERNAL_API_SECRET',
  'FRONTEND_URLS',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
] as const;

// Các bí mật dùng ký token/xác thực nội bộ phải đủ dài để chống brute-force offline (32 ký tự chuẩn HS256).
const SECRET_MIN_LENGTH = 32;
const LONG_SECRETS = ['JWT_ACCESS_SECRET', 'INTERNAL_API_SECRET'] as const;

// Kiểm tra biến môi trường bắt buộc trên production trước khi mở port (gọi từ bin/www.ts).
// Chỉ báo tên biến bị thiếu hoặc quá ngắn, tuyệt đối không in giá trị. Nhận `env` để dễ viết unit test.
export function assertProductionConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const missing = PRODUCTION_REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Thiếu biến môi trường cho production: ${missing.join(', ')}`);
  }

  const short = LONG_SECRETS.filter((name) => (env[name] ?? '').length < SECRET_MIN_LENGTH);
  if (short.length > 0) {
    throw new Error(
      `Biến bí mật quá ngắn cho production: ${short.join(', ')} (cần ít nhất ${SECRET_MIN_LENGTH} ký tự)`,
    );
  }
}

const config: EnvConfig = {
  port,
  databaseUrl,
  dbPoolMax,
  jwtAccessSecret,
  cloudinary,
};

export default config;

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import app from '../../../app';
import { BRAND } from './factories';

/**
 * Helper gọi HTTP API bằng `supertest` cho bộ test tích hợp có database thật.
 *
 * Lưu ý quan trọng về IP giả lập (`X-Forwarded-For`):
 * Ứng dụng Express bật `app.set('trust proxy', 1)` nên middleware `express-rate-limit`
 * lấy IP khách hàng từ header `X-Forwarded-For`. Nếu không tự xoay IP cho từng request,
 * bộ giới hạn toàn cục (100 request / 15 phút / IP) sẽ bắt đầu trả 429 giữa chừng,
 * khiến các test phía sau bị lỗi oan dù nghiệp vụ không sai.
 * Phần kiểm thử riêng cho rate limiting nằm tại `test/ratelimit.test.ts`.
 */

let ipCounter = 0;

/**
 * Sinh địa chỉ IPv4 giả lập duy nhất trong dải mạng nội bộ `10.x.y.z`
 * để mỗi request trong test có một định danh client độc lập.
 */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

type Options = {
  /** JWT access token nếu endpoint yêu cầu đăng nhập. */
  token?: string;
  /**
   * Brand slug gửi qua header `X-Brand-Slug`.
   * Truyền `null` để cố tình bỏ qua header này (dùng khi test luồng thiếu brand).
   */
  brand?: string | null;
};

/**
 * Khởi tạo một request supertest tới `app`, tự động gắn IP riêng,
 * header `X-Brand-Slug` (mặc định là `BRAND`, trừ khi `opts.brand === null`)
 * và header `Authorization: Bearer ...` nếu có `opts.token`.
 */
export function call(method: Method, url: string, opts: Options = {}) {
  let req = request(app)[method](url).set('X-Forwarded-For', nextIp());

  if (opts.brand !== null) {
    req = req.set('X-Brand-Slug', opts.brand ?? BRAND);
  }

  if (opts.token) {
    req = req.set('Authorization', `Bearer ${opts.token}`);
  }

  return req;
}

/**
 * Regex phát hiện dấu hiệu rò rỉ chi tiết nội bộ ra response (tên lỗi Prisma,
 * stack trace, đường dẫn `node_modules` hoặc file mã nguồn `.ts:line`).
 * Mọi response lỗi 4xx/5xx khớp regex này đều bị coi là lộ thông tin nhạy cảm.
 */
export const LEAK = /prisma|stack|node_modules|at \w+ \(|\.ts:\d+/i;

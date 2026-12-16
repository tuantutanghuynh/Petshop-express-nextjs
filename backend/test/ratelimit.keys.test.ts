// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { bearer, tokenFor, unsignedToken } from './helpers';
import jwt from 'jsonwebtoken';

/**
 * Kiểm thử cách bộ giới hạn tần suất API toàn cục (global API rate limiter — 100 request / 15 phút)
 * phân nhóm request vào đúng "xô" (bucket) của ai.
 *
 * Tại sao cần kiểm tra cơ chế phân khóa (rate-limit key) thay vì chỉ đếm theo IP?
 * - Server Next.js SSR gọi API thay cho mọi khách truy cập từ CÙNG MỘT IP: nếu đếm theo IP,
 *   chỉ cần vài chục lượt xem trang là toàn bộ storefront sẽ bị khóa với lỗi 429.
 * - Người dùng điện thoại dùng 4G thường đi qua carrier NAT nên dùng chung IP với rất nhiều người khác.
 *
 * Quy tắc hệ thống cần kiểm chứng:
 * 1. Có access token hợp lệ → đếm hạn mức theo từng user (không gộp theo IP).
 * 2. Không có token hoặc token không hợp lệ → đếm hạn mức theo IP (token giả/ngẫu nhiên không được
 *    tạo ra bucket mới để lách giới hạn).
 * 3. Request nội bộ từ Next.js mang header `X-Internal-Secret` khớp `INTERNAL_API_SECRET` → miễn giới hạn;
 *    nếu secret sai → xử lý như request bình thường.
 * 4. Khi `INTERNAL_API_SECRET` chưa được cấu hình → bỏ qua header, giá trị rỗng tuyệt đối không được khớp.
 *
 * Ghi chú: Suite dùng route không tồn tại (`/api/v1/unknown`) để test nhanh và nhẹ:
 * rate limiter vẫn đếm request trước, sau đó Express trả về 404 (chưa đụng DB).
 */

const SECRET = 'internal_test_secret_value_0123456789';
const URL = '/api/v1/unknown';

// Tạo một instance Express app hoàn toàn mới (kèm bộ đếm rate limiter trong bộ nhớ mới)
// để mỗi test case chạy độc lập, không bị ảnh hưởng bởi số lượt đếm của test trước.
async function freshApp(
  env: Record<string, string | undefined> = { INTERNAL_API_SECRET: SECRET },
) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) {
      vi.stubEnv(k, '');
    } else {
      vi.stubEnv(k, v);
    }
  }
  const { default: app } = await import('../app');
  return app;
}

// Helper tạo access token hợp lệ cho một user cụ thể (theo `sub`).
function userToken(sub: string) {
  return jwt.sign(
    { sub, role: 'customer' },
    process.env.JWT_ACCESS_SECRET as string,
    { expiresIn: '15m' },
  );
}

// Helper gửi liên tiếp `n` request GET với cùng bộ header và trả về mảng HTTP status code.
async function burst(
  app: Awaited<ReturnType<typeof freshApp>>,
  n: number,
  headers: Record<string, string>,
) {
  const statuses: number[] = [];
  for (let i = 0; i < n; i += 1)
    statuses.push((await request(app).get(URL).set(headers)).status);
  return statuses;
}

// Nhóm kịch bản kiểm tra cách xác định bucket cho user đăng nhập, khách ẩn danh, token giả và request nội bộ.
describe('global API limiter — whose bucket a request falls into', () => {
  // Bối cảnh: Hai user đã đăng nhập (Alice và Bob) truy cập từ cùng một địa chỉ IP.
  // Hành động: Alice gửi 101 request, sau đó Bob gửi 5 request từ đúng IP đó.
  // Kết quả mong đợi: Alice chạm ngưỡng 429 ở request thứ 101, còn Bob vẫn có bucket riêng và nhận 404 bình thường.
  it('logged-in users behind the same IP each get their own 100 requests', async () => {
    const app = await freshApp();
    const ip = { 'X-Forwarded-For': '203.0.113.10' };

    // Alice gửi 101 request: request thứ 100 vẫn qua limiter (404), request thứ 101 bị chặn (429).
    const alice = await burst(app, 101, { ...ip, ...bearer(userToken('alice')) });
    expect(alice[99]).toBe(404);
    expect(alice[100]).toBe(429);

    // Bob dùng chung IP với Alice nhưng đăng nhập tài khoản khác nên không bị liên lụy.
    const bob = await burst(app, 5, { ...ip, ...bearer(userToken('bob')) });
    expect(bob.every((s) => s === 404)).toBe(true);
  });

  // Bối cảnh: Một user (Carol) liên tục thay đổi địa chỉ IP trên mỗi request.
  // Hành động: Carol gửi 101 request với 101 IP giả lập khác nhau nhưng cùng một token.
  // Kết quả mong đợi: Limiter gom theo user ID nên request thứ 101 vẫn bị chặn với mã 429.
  it('one user cannot escape the limit by changing IP', async () => {
    const app = await freshApp();
    const statuses: number[] = [];

    for (let i = 0; i < 101; i += 1) {
      statuses.push(
        (
          await request(app)
            .get(URL)
            .set({
              'X-Forwarded-For': `198.51.100.${i % 250}`,
              ...bearer(userToken('carol')),
            })
        ).status,
      );
    }

    expect(statuses[100]).toBe(429);
  });

  // Bối cảnh: Khách chưa đăng nhập (không có header Authorization) gửi từ một IP cố định.
  // Hành động: Gửi 101 request liên tiếp.
  // Kết quả mong đợi: 100 request đầu đi qua (trả 404), request thứ 101 bị chặn (trả 429).
  it('anonymous requests are still limited per IP', async () => {
    const app = await freshApp();
    const statuses = await burst(app, 101, { 'X-Forwarded-For': '203.0.113.20' });

    expect(statuses.slice(0, 100).every((s) => s === 404)).toBe(true);
    expect(statuses[100]).toBe(429);
  });

  // Bối cảnh: Kẻ tấn công gửi các loại token không hợp lệ (không ký, ký sai secret, hết hạn, chuỗi rác)
  // và đổi token ở mỗi request để cố tình né rate limit từ cùng một IP.
  // Hành động: Gửi 101 request từ một IP, mỗi request đính kèm một token lỗi khác nhau.
  // Kết quả mong đợi: Token lỗi không được cấp bucket riêng mà bị gom vào bucket của IP → request thứ 101 bị 429.
  it.each([
    ['an unsigned (alg: none) token', () => unsignedToken('customer')],
    [
      'a token signed with the wrong secret',
      () => jwt.sign({ sub: 'x', role: 'customer' }, 'not-the-secret'),
    ],
    ['an expired token', () => tokenFor('customer', { expiresIn: -10 })],
    ['garbage', () => 'abc.def.ghi'],
  ])(
    '%s does not buy a fresh bucket — it is counted against the IP',
    async (_name, make) => {
      const app = await freshApp();
      const statuses: number[] = [];

      for (let i = 0; i < 101; i += 1) {
        // Tạo token không hợp lệ khác nhau ở từng lượt gọi từ cùng một IP.
        const token = `${make()}${i}`;
        statuses.push(
          (
            await request(app)
              .get(URL)
              .set({
                'X-Forwarded-For': '203.0.113.30',
                Authorization: `Bearer ${token}`,
              })
          ).status,
        );
      }

      expect(statuses[100]).toBe(429);
    },
  );

  // Bối cảnh: Server Next.js gọi API nội bộ (ví dụ render trang SSR) kèm đúng `X-Internal-Secret`.
  // Hành động: Gửi 150 request (vượt xa ngưỡng 100) từ cùng một IP nội bộ.
  // Kết quả mong đợi: Toàn bộ 150 request đều được miễn giới hạn và đi tới router (trả 404).
  it('the Next.js server (correct X-Internal-Secret) is never rate limited', async () => {
    const app = await freshApp();
    const statuses = await burst(app, 150, {
      'X-Forwarded-For': '10.0.0.5',
      'X-Internal-Secret': SECRET,
    });

    expect(statuses.every((s) => s === 404)).toBe(true);
  });

  // Bối cảnh: Request đính kèm `X-Internal-Secret` nhưng sai giá trị bí mật.
  // Hành động: Gửi 101 request từ một IP.
  // Kết quả mong đợi: Bị coi như khách ẩn danh bình thường, chạm ngưỡng 429 ở request thứ 101.
  it('a wrong X-Internal-Secret is treated as an ordinary anonymous request', async () => {
    const app = await freshApp();
    const statuses = await burst(app, 101, {
      'X-Forwarded-For': '10.0.0.6',
      'X-Internal-Secret': 'guess',
    });

    expect(statuses[100]).toBe(429);
  });

  // Bối cảnh: Biến môi trường `INTERNAL_API_SECRET` không được thiết lập (rỗng/undefined).
  // Hành động: Gửi 101 request kèm header `X-Internal-Secret: ''` để thử khớp chuỗi rỗng.
  // Kết quả mong đợi: Không được phép bỏ qua giới hạn, request thứ 101 vẫn bị chặn 429.
  it('with INTERNAL_API_SECRET unset, even an empty header value does not bypass the limit', async () => {
    const app = await freshApp({ INTERNAL_API_SECRET: undefined });
    const statuses = await burst(app, 101, {
      'X-Forwarded-For': '10.0.0.7',
      'X-Internal-Secret': '',
    });

    expect(statuses[100]).toBe(429);
  });
});

// Nhóm kịch bản kiểm tra request chuyển tiếp qua Next.js BFF (ví dụ đăng nhập, giỏ hàng, thanh toán).
// Những request này KHÔNG phải lượt render trang công khai nên vẫn phải bị giới hạn theo từng khách,
// dựa trên IP thật mà Next.js gửi qua header `X-Client-IP`.
// Header `X-Client-IP` CHỈ được tin cậy khi đi kèm đúng `X-Internal-Secret`, tránh kẻ tấn công tự giả mạo IP.
describe('global API limiter — requests forwarded by the Next.js BFF', () => {
  // Bối cảnh: Server Next.js (IP 10.0.0.8) chuyển tiếp request của hai khách hàng khác nhau bằng `X-Client-IP`
  // kèm đúng `X-Internal-Secret`.
  // Hành động: Khách 1 gửi 101 request, sau đó khách 2 gửi 5 request qua cùng server Next.js.
  // Kết quả mong đợi: Khách 1 bị chặn 429 ở lượt thứ 101, còn khách 2 vẫn giữ bucket riêng và nhận 404.
  it('a forwarded visitor request (secret + X-Client-IP) is limited by that visitor IP', async () => {
    const app = await freshApp();

    const statuses = await burst(app, 101, {
      'X-Forwarded-For': '10.0.0.8',
      'X-Internal-Secret': SECRET,
      'X-Client-IP': '203.0.113.50',
    });
    expect(statuses[100]).toBe(429);

    // Một khách khác được chuyển tiếp từ cùng server Next.js vẫn còn nguyên hạn mức.
    const other = await burst(app, 5, {
      'X-Forwarded-For': '10.0.0.8',
      'X-Internal-Secret': SECRET,
      'X-Client-IP': '203.0.113.51',
    });
    expect(other.every((s) => s === 404)).toBe(true);
  });

  // Bối cảnh: Client bên ngoài tự chèn `X-Client-IP` thay đổi liên tục nhưng KHÔNG có `X-Internal-Secret`.
  // Hành động: Gửi 101 request từ một IP cố định với 101 giá trị `X-Client-IP` giả mạo khác nhau.
  // Kết quả mong đợi: `X-Client-IP` bị bỏ qua, limiter vẫn tính theo IP kết nối thật → request thứ 101 bị 429.
  it('X-Client-IP without the secret is ignored (cannot dodge the limit by rotating it)', async () => {
    const app = await freshApp();
    const statuses: number[] = [];

    for (let i = 0; i < 101; i += 1) {
      statuses.push(
        (
          await request(app)
            .get(URL)
            .set({
              'X-Forwarded-For': '203.0.113.60',
              'X-Client-IP': `198.51.100.${i % 250}`,
            })
        ).status,
      );
    }

    expect(statuses[100]).toBe(429);
  });

  // Bối cảnh: Kiểm tra trực tiếp hàm helper `clientIp` khi `X-Client-IP` hợp lệ, sai định dạng, hoặc thiếu secret.
  // Hành động: Gọi `clientIp` với request giả lập mang các tổ hợp header khác nhau.
  // Kết quả mong đợi: Trả về `X-Client-IP` nếu đúng secret và đúng định dạng IP;
  // ngược lại (IP rác hoặc thiếu secret) phải quay về dùng IP kết nối gốc (`req.ip`).
  it('a malformed X-Client-IP falls back to the connection IP', async () => {
    // Nạp lại module sau khi stub env vì `config/env.ts` đọc `INTERNAL_API_SECRET` ngay lúc import.
    vi.resetModules();
    vi.stubEnv('INTERNAL_API_SECRET', SECRET);
    const { clientIp } = await import('../middlewares/rateLimitKeys');

    // Tạo đối tượng request tối giản chỉ có `ip` và hàm đọc header `get`.
    const req = (h: Record<string, string>) =>
      ({ ip: '10.0.0.9', get: (n: string) => h[n] }) as never;

    expect(
      clientIp(
        req({ 'X-Internal-Secret': SECRET, 'X-Client-IP': '203.0.113.70' }),
      ),
    ).toBe('203.0.113.70');
    expect(
      clientIp(req({ 'X-Internal-Secret': SECRET, 'X-Client-IP': 'not-an-ip' })),
    ).toBe('10.0.0.9');
    expect(clientIp(req({ 'X-Client-IP': '203.0.113.70' }))).toBe('10.0.0.9');
  });
});

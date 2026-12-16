// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử hệ thống ghi log có cấu trúc cho HTTP request (đặc tả 2026-11-04, CLAUDE.md §6).
 * Mỗi request tạo một dòng log JSON có gắn request id và tuyệt đối không ghi nhận thông tin nhạy cảm
 * (Bearer token, cookie, internal secret, hay query string).
 *
 * Lưu ý kỹ thuật: bộ test dùng `createLogger` thật với đích ghi (destination) trong bộ nhớ (`lines`),
 * nên toàn bộ cơ chế che giấu dữ liệu nhạy cảm (redaction) và phân cấp mức log (level) đều là code thật.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bearer, tokenFor } from './helpers';

// Kiểu rút gọn mô tả cấu trúc một dòng log JSON sau khi parse để dễ viết assertion.
type Line = Record<string, unknown> & {
  level?: string;
  reqId?: string;
  req?: { id?: string; path?: string };
  res?: { statusCode?: number };
};

// Bộ đệm lưu toàn bộ các dòng log JSON sinh ra trong từng test case.
let lines: Line[] = [];

/**
 * Tạo lại instance `app` mới hoàn toàn với logger ghi vào mảng `lines` trong RAM.
 * Dùng `vi.resetModules()` và `vi.doMock()` để đảm bảo mỗi test có trạng thái độc lập
 * (đặc biệt là bộ đếm rate limit và module logger).
 */
async function freshApp() {
  lines = [];
  vi.resetModules();
  vi.doMock('../utils/logger', async () => {
    const actual = await vi.importActual<typeof import('../utils/logger')>('../utils/logger');
    const logger = actual.createLogger({
      write: (s: string) => {
        lines.push(JSON.parse(s) as Line);
      },
    });
    return { ...actual, logger, default: logger };
  });
  const { default: app } = await import('../app');
  return app;
}

// Chờ hết lượt event loop hiện tại để middleware ghi log hoàn tất việc flush dữ liệu vào mảng `lines`.
const flushed = () => new Promise((r) => setImmediate(r));

// Chuyển toàn bộ các dòng log đã ghi thành một chuỗi JSON duy nhất để kiểm tra rò rỉ dữ liệu.
const raw = () => JSON.stringify(lines);

// Gỡ mock logger trước mỗi test để tránh trạng thái mock rò rỉ giữa các test.
beforeEach(() => {
  vi.doUnmock('../utils/logger');
});

// Nhóm kiểm thử xử lý header X-Request-Id (tự sinh UUID, giữ lại ID hợp lệ từ BFF, thay thế ID xấu).
describe('request id', () => {
  // Bối cảnh: gửi request không kèm header X-Request-Id.
  // Kỳ vọng: server tự sinh UUID (36 ký tự hex + gạch nối) và trả lại trong header X-Request-Id.
  it('answers every request with an X-Request-Id', async () => {
    const res = await request(await freshApp()).get('/api/v1/unknown');

    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  // Bối cảnh: gửi request kèm X-Request-Id hợp lệ từ tầng BFF (`bff-abc12345`).
  // Kỳ vọng: giữ nguyên ID đó trong header phản hồi và ghi nhận đúng vào trường `req.id` của log.
  it('keeps a well-formed id sent by the BFF and logs it', async () => {
    const res = await request(await freshApp())
      .get('/api/v1/unknown')
      .set('X-Request-Id', 'bff-abc12345');
    await flushed();

    expect(res.headers['x-request-id']).toBe('bff-abc12345');
    expect(lines.some((l) => l.req?.id === 'bff-abc12345')).toBe(true);
  });

  // Bối cảnh: client gửi X-Request-Id không hợp lệ (quá ngắn, quá dài, chứa ký tự HTML hoặc khoảng trắng).
  // Kỳ vọng: server bỏ qua giá trị client gửi và thay thế bằng một UUID mới hợp lệ (chống log injection).
  it.each([
    ['too short', 'a'],
    ['too long', 'x'.repeat(101)],
    // (Ký tự xuống dòng thậm chí không gửi đi được: HTTP client của Node tự từ chối trước khi truyền.)
    ['markup', 'abc12345<x>'],
    ['a space', 'abc 12345'],
  ])('replaces an id with %s', async (_label, id) => {
    const res = await request(await freshApp())
      .get('/api/v1/unknown')
      .set('X-Request-Id', id);

    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

// Nhóm kiểm thử cơ chế bảo mật nội dung log (redaction): không ghi bí mật và dữ liệu cá nhân trong query string.
describe('what a log line may contain', () => {
  // Bối cảnh: gửi request có đầy đủ Authorization Bearer token, Cookie refresh token và X-Internal-Secret.
  // Kỳ vọng: log vẫn được ghi nhận, nhưng toàn bộ nội dung log không chứa bất kỳ giá trị bí mật nào trong 3 header trên.
  it('never contains the token, cookie or internal secret', async () => {
    const token = tokenFor('admin');

    await request(await freshApp())
      .get('/api/v1/unknown')
      .set(bearer(token))
      .set('Cookie', 'sc_rt=very-secret-cookie')
      .set('X-Internal-Secret', 'internal-secret-value');
    await flushed();

    expect(lines.length).toBeGreaterThan(0);
    expect(raw()).not.toContain(token);
    expect(raw()).not.toContain('very-secret-cookie');
    expect(raw()).not.toContain('internal-secret-value');
  });

  // Bối cảnh: gửi request kèm query string chứa dữ liệu nhạy cảm như số điện thoại (`?q=0912345678`).
  // Kỳ vọng: log chỉ lưu phần đường dẫn thuần (`/api/v1/unknown`) và loại bỏ hoàn toàn query string.
  it('logs the path without the query string', async () => {
    await request(await freshApp()).get('/api/v1/unknown?q=0912345678');
    await flushed();

    expect(lines.some((l) => l.req?.path === '/api/v1/unknown')).toBe(true);
    expect(raw()).not.toContain('0912345678');
  });
});

// Nhóm kiểm thử phân loại mức log và lọc bớt các request nhiễu (rate limit, lỗi 500, health probe).
describe('which requests are logged', () => {
  // Bối cảnh: một IP gửi liên tiếp 101 request để vượt ngưỡng rate limit (100 req/cửa sổ thời gian).
  // Kỳ vọng: request bị chặn (HTTP 429) phải được ghi log ở mức cảnh báo (`warn`).
  it('logs a rate limited request as a warning', async () => {
    const app = await freshApp();

    // Gửi 101 request cùng một địa chỉ IP để kích hoạt phản hồi 429 Too Many Requests.
    for (let i = 0; i < 101; i += 1)
      await request(app).get('/api/v1/unknown').set('X-Forwarded-For', '203.0.113.50');
    await flushed();

    expect(lines.some((l) => l.level === 'warn' && l.res?.statusCode === 429)).toBe(true);
  });

  // Bối cảnh: gọi endpoint đọc chi tiết sản phẩm khi không có DB thật -> Prisma ném lỗi bất ngờ -> HTTP 500.
  // Kỳ vọng: server ghi log mức `error` với message `'unhandled error'` và gắn đúng `reqId` khớp header `X-Request-Id` để tiện truy vết.
  it('ties an unexpected error to its request id', async () => {
    // Bộ test này không khởi tạo database: truy vấn sản phẩm sẽ lỗi bên trong Prisma -> trả về lỗi 500 chung.
    const res = await request(await freshApp()).get('/api/v1/products/any-slug');
    await flushed();

    expect(res.status).toBe(500);
    const id = res.headers['x-request-id'];
    expect(
      lines.some((l) => l.level === 'error' && l.reqId === id && l.msg === 'unhandled error'),
    ).toBe(true);
  });

  // Bối cảnh: hệ thống giám sát gọi định kỳ vào `/health`.
  // Kỳ vọng: không sinh ra bất kỳ dòng log nào (`lines` rỗng) để tránh làm ngập file log.
  it('does not log health probes', async () => {
    await request(await freshApp()).get('/health');
    await flushed();

    expect(lines).toEqual([]);
  });
});

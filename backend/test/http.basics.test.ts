// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hành vi HTTP nền tảng của ứng dụng Express:
 * - Endpoint kiểm tra sức khỏe (/health) cho liveness probe.
 * - Phản hồi 404 chuẩn hóa và không rò rỉ thông tin nội bộ với các route không tồn tại.
 * - Các security header cơ bản (ẩn X-Powered-By, bật X-Content-Type-Options).
 * - Chính sách CORS theo whitelist (chỉ cấp quyền credentials cho origin hợp lệ).
 * - Xử lý lỗi body request không hợp lệ (JSON lỗi cú pháp -> 400, quá giới hạn 10MB -> 413).
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../app';

/**
 * Helper kiểm tra payload phản hồi lỗi không chứa dấu vết nội bộ
 * (như prisma, node_modules, stack trace hay đường dẫn file .ts).
 */
const noInternalsLeaked = (body: unknown) =>
  expect(JSON.stringify(body)).not.toMatch(/prisma|node_modules|at \w+ \(|\.ts:\d+/i);

// Nhóm kiểm thử hành vi HTTP cơ bản: health check, route 404 và security header.
describe('basic HTTP behaviour', () => {
  // Bối cảnh: gọi GET /health không kèm thông tin xác thực.
  // Kỳ vọng: trả về HTTP 200 và body { status: 'ok' } để load balancer/orchestrator kiểm tra.
  it('answers the liveness probe without credentials', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  // Bối cảnh: gửi GET tới các đường dẫn không tồn tại hoặc đường dẫn có dấu hiệu path traversal.
  // Kỳ vọng: trả về HTTP 404 theo đúng cấu trúc envelope { data: null, meta: null, error: { code: 'NOT_FOUND' } }
  // và tuyệt đối không lộ thông tin nội bộ server.
  it.each([
    '/api/v1/does-not-exist',
    '/nope',
    '/api/v1/products/../../etc/passwd',
  ])('returns a 404 error envelope for unknown route %s', async (path) => {
    const res = await request(app).get(path);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      data: null,
      meta: null,
      error: { code: 'NOT_FOUND' },
    });
    noInternalsLeaked(res.body);
  });

  // Bối cảnh: gửi GET /health để kiểm tra các header bảo mật mặc định (Helmet / Express config).
  // Kỳ vọng: ẩn header X-Powered-By (không lộ framework Express) và đặt X-Content-Type-Options = nosniff.
  it('sets the standard security headers and hides the framework', async () => {
    const res = await request(app).get('/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

// Nhóm kiểm thử chính sách CORS nhằm đảm bảo chỉ các origin nằm trong whitelist mới được phép truy cập.
describe('CORS', () => {
  // Bối cảnh: gửi request kèm Origin là frontend đã cấu hình (http://localhost:3000).
  // Kỳ vọng: server trả về Access-Control-Allow-Origin khớp với origin đó và bật Allow-Credentials = 'true'.
  it('allows the configured frontend origin with credentials', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'http://localhost:3000');

    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  // Bối cảnh: gửi request kèm Origin lạ không nằm trong whitelist (https://evil.example.com).
  // Kỳ vọng: không trả về header Access-Control-Allow-Origin để trình duyệt chặn đọc phản hồi.
  it('does not grant access to an unknown origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  // Đặc tả (CLAUDE.md mục 8) yêu cầu CORS theo dạng *whitelist* chặt chẽ.
  // Nếu chấp nhận đại trà mọi subdomain "*.vercel.app" cùng với `credentials: true`,
  // bất kỳ ai cũng có thể đăng ký một trang trên Vercel để đọc phản hồi đã xác thực của người dùng.
  // Bối cảnh: gửi request từ một subdomain *.vercel.app bất kỳ của kẻ tấn công.
  // Kỳ vọng: bị từ chối cấp header Access-Control-Allow-Origin.
  it('does not grant credentialed access to an arbitrary *.vercel.app origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://attacker-site.vercel.app');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

// Nhóm kiểm thử cách server xử lý body request bị lỗi cú pháp hoặc vượt quá dung lượng cho phép.
describe('request body handling', () => {
  // Bối cảnh: gửi POST tới /api/v1/auth/login với chuỗi JSON bị cắt cụt (malformed JSON).
  // Kỳ vọng: trả về HTTP 400 (lỗi phía client, không phải 500) và không rò rỉ stack trace nội bộ.
  it('answers 400 (not 500) for malformed JSON', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.com", "password": ');

    expect(res.status).toBe(400);
    noInternalsLeaked(res.body);
  });

  // Bối cảnh: gửi POST có body JSON nặng ~11MB (vượt ngưỡng tối đa 10MB).
  // Kỳ vọng: trả về HTTP 413 Payload Too Large (không bị crash thành 500).
  it('answers 413 (not 500) when the body exceeds the 10MB limit', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({
          email: 'a@b.com',
          password: 'x'.repeat(11 * 1024 * 1024),
        }),
      );

    expect(res.status).toBe(413);
  });
});

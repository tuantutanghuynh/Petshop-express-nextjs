// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử toàn diện các endpoint xác thực (`register`, `login`, `refresh`, `logout`, `me`,
 * `password reset`) trên database PostgreSQL thật.
 *
 * Bao phủ các cấp độ kiểm thử sâu (L0–L9) và kiểm thử tranh chấp giao dịch (race condition):
 * - Nguồn quy chuẩn: `routes/auth.route.ts` (quy tắc validate), `services/token.service.ts`
 *   (xoay vòng refresh token + phát hiện tái sử dụng token), `CLAUDE.md §8` (không cho phép
 *   dò tìm tài khoản, không ghi log token, không trả về trường nhạy cảm trong response).
 *
 * Các luồng ghi có nguy cơ xảy ra race condition cần kiểm tra đồng thời bằng `Promise.all`:
 * - `register`: kiểm tra email rồi mới insert `User` → trùng email cùng lúc có bị trả 500 không?
 * - `rotateRefreshToken`: tìm → thu hồi → cấp mới không nguyên tử → 1 token tạo ra nhiều phiên sống?
 * - `resetPassword`: tìm token → đổi mật khẩu → xóa token không nguyên tử → tái sử dụng token hoặc trả 500?
 */
import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pool, countRows } from './helpers/db';
import { call, LEAK } from './helpers/http';
import { ITER, statusHistogram } from './helpers/concurrency';
import { createUser } from './helpers/factories';

// Mật khẩu mạnh mẫu thỏa mãn quy tắc kiểm tra độ phức tạp của hệ thống.
const STRONG = 'Secret#123';

// Hàm băm SHA-256 giống cách backend lưu `tokenHash` của token đặt lại mật khẩu vào DB.
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// Các helper gọi nhanh endpoint auth (brand: null vì tài khoản khách hàng dùng chung giữa các thương hiệu).
const register = (body: Record<string, unknown>) =>
  call('post', '/api/v1/auth/register', { brand: null }).send(body);

const login = (email: string, password: string) =>
  call('post', '/api/v1/auth/login', { brand: null }).send({ email, password });

const refresh = (refreshToken: string) =>
  call('post', '/api/v1/auth/refresh', { brand: null }).send({ refreshToken });

// Khôi phục mọi mock/spy sau mỗi test để đảm bảo tính độc lập.
afterEach(() => {
  vi.restoreAllMocks();
});

// Nhóm test API đăng ký tài khoản (`POST /api/v1/auth/register`).
describe('register', () => {
  // Đầu vào: thông tin đăng ký hợp lệ (email, mật khẩu mạnh, họ tên tiếng Việt)
  // → gọi register → trả về 201 với role customer, cặp accessToken/refreshToken, mật khẩu lưu dạng bcrypt hash và không lộ passwordHash.
  it('L0 creates a customer, hashes the password and returns both tokens', async () => {
    const res = await register({
      email: 'an@example.com',
      password: STRONG,
      confirmPassword: STRONG,
      fullName: 'Nguyễn An',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user).toEqual({
      id: expect.any(String),
      email: 'an@example.com',
      fullName: 'Nguyễn An',
      role: 'customer',
    });
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.refreshToken).toMatch(/^[0-9a-f]{80}$/);

    // Kiểm tra trực tiếp trong DB: mật khẩu phải được băm bằng bcrypt, tuyệt đối không lưu dạng văn bản thuần
    const { rows } = await pool.query(
      `SELECT "passwordHash" FROM "User" WHERE email = 'an@example.com'`,
    );
    expect(rows[0].passwordHash).toMatch(/^\$2[aby]\$/);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  // Đầu vào: payload đăng ký cố tình chèn thêm `role: 'admin'` (tấn công mass assignment)
  // → gọi register → server bỏ qua trường role client gửi lên và luôn tạo tài khoản với role 'customer'.
  it('L8 ignores a client-supplied role (mass assignment): nobody can register as admin', async () => {
    const res = await register({
      email: 'evil@example.com',
      password: STRONG,
      confirmPassword: STRONG,
      role: 'admin',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('customer');
  });

  // Đầu vào: email đã tồn tại trong DB, thử đăng ký lại bằng chữ thường và chữ hoa lẫn lộn
  // → gọi register → cả hai đều bị từ chối 409 (do email được chuẩn hóa lowercase trước khi tra cứu) và DB vẫn chỉ có 1 user.
  it('L4 rejects an email already registered with 409, including a different letter case', async () => {
    await createUser({ email: 'binh@example.com' });
    const same = await register({
      email: 'binh@example.com',
      password: STRONG,
      confirmPassword: STRONG,
    });
    const upper = await register({
      email: 'BINH@Example.com',
      password: STRONG,
      confirmPassword: STRONG,
    });
    expect(same.status).toBe(409);
    // normalizeEmail đưa về chữ thường trước khi kiểm tra trùng
    expect(upper.status).toBe(409);
    expect(await countRows('User')).toBe(1);
  });

  // Đầu vào: họ tên tiếng Việt có đầy đủ dấu và ký tự emoji
  // → gọi register → lưu trữ và trả về nguyên vẹn không bị lỗi font hay cắt ký tự.
  it('L9 keeps Vietnamese names with diacritics and emoji intact', async () => {
    const res = await register({
      email: 'anh@example.com',
      password: STRONG,
      confirmPassword: STRONG,
      fullName: 'Trần Thị Ánh 🐶',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user.fullName).toBe('Trần Thị Ánh 🐶');
  });

  // Đầu vào: bắn 10 request đăng ký cùng một email song song cùng lúc, lặp lại `ITER` vòng
  // → gọi Promise.all(10 register) → chỉ tạo đúng 1 user (1 mã 201), 9 request còn lại trả 409 (tuyệt đối không trả 500).
  it(`L6 the same email registered 10 times at once creates ONE account and answers 409 to the rest (never 500) — ${ITER}x`, async () => {
    // Rủi ro check-then-insert: cả 10 request cùng chạy `findUnique(email)` → null rồi đồng loạt
    // INSERT. Unique index làm 9 request dính lỗi Prisma P2002; nếu errorHandler không ánh xạ P2002
    // sang EMAIL_TAKEN (409) thì client sẽ nhận lỗi 500.
    const failures: unknown[] = [];
    for (let i = 0; i < ITER; i += 1) {
      const email = `race${i}@example.com`;
      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          register({ email, password: STRONG, confirmPassword: STRONG }),
        ),
      );
      const hist = statusHistogram(responses);
      const users = await countRows('User', 'email = $1', [email]);
      if (users !== 1 || hist[201] !== 1 || hist[409] !== 9) {
        failures.push({ iteration: i, users, hist });
      }
    }
    expect(failures).toEqual([]);
  });
});

// Nhóm test API đăng nhập (`POST /api/v1/auth/login`).
describe('login', () => {
  // Đầu vào: email và mật khẩu đúng của tài khoản đã tạo
  // → gọi login → trả 200 kèm token và chỉ trả đúng 4 trường công khai của user (không lộ passwordHash hay trường nội bộ).
  it('L0 returns tokens and the public user fields only', async () => {
    const u = await createUser({ email: 'chi@example.com' });
    const res = await login('chi@example.com', u.password);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data.user).sort()).toEqual([
      'email',
      'fullName',
      'id',
      'role',
    ]);
  });

  // Đầu vào: một lần nhập sai mật khẩu cho email có thật, một lần nhập email không tồn tại
  // → gọi login → cả hai trả về mã 401 và body giống hệt nhau để kẻ tấn công không dò được email đã đăng ký.
  it('L3/L8 wrong password and unknown email are indistinguishable (no account enumeration)', async () => {
    const u = await createUser({ email: 'dung@example.com' });
    const wrong = await login(u.email, 'Wrong#123');
    const unknown = await login('nobody@example.com', 'Wrong#123');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  // Đầu vào: mật khẩu chứa chuỗi SQL injection, thẻ script XSS hoặc chuỗi cực dài 10.000 ký tự
  // → gọi login → trả 401 sạch sẽ, không gây lỗi 500 và không làm rò rỉ stack trace / chi tiết nội bộ.
  it.each([
    ["' OR 1=1 --", 'sql injection in password'],
    ['<script>alert(1)</script>', 'markup in password'],
    ['x'.repeat(10_000), '10 000-character password'],
  ])('L8 %s → 401 without leaking internals (%s)', async (password) => {
    await createUser({ email: 'em@example.com' });
    const res = await login('em@example.com', password);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });
});

// Nhóm test xoay vòng refresh token (`refresh`), phát hiện tái sử dụng token bị đánh cắp và đăng xuất (`logout`).
describe('refresh token rotation', () => {
  // Helper tạo một user mới và đăng nhập để lấy refresh token ban đầu cho mỗi test.
  async function session() {
    const u = await createUser();
    const res = await login(u.email, u.password);
    return { user: u, refreshToken: res.body.data.refreshToken as string };
  }

  // Đầu vào: refresh token hợp lệ đang hoạt động
  // → đổi lấy cặp token mới, sau đó cố tình dùng lại token cũ → lần đầu 200 và sinh token mới;
  // dùng lại token cũ bị từ chối 401 đồng thời kích hoạt cơ chế hủy cả nhánh token (token vừa cấp cũng thành 401).
  it('L0 exchanges a refresh token for a new pair and the old one stops working', async () => {
    const { refreshToken } = await session();
    const first = await refresh(refreshToken);
    expect(first.status).toBe(200);
    expect(first.body.data.refreshToken).not.toBe(refreshToken);

    // Dùng lại token CŨ là dấu hiệu token đã bị đánh cắp...
    const replay = await refresh(refreshToken);
    expect(replay.status).toBe(401);

    // ...cơ chế phát hiện tái sử dụng (reuse detection) lập tức thu hồi cả họ token, bao gồm token vừa cấp mới.
    const afterTheft = await refresh(first.body.data.refreshToken);
    expect(afterTheft.status).toBe(401);
  });

  // Đầu vào: refresh token đã bị lùi `expiresAt` về quá khứ 1 giây trong DB
  // → gọi refresh → bị từ chối với mã 401.
  it('L9 an expired refresh token is refused', async () => {
    const { refreshToken } = await session();
    await pool.query(`UPDATE "RefreshToken" SET "expiresAt" = now() - interval '1 second'`);
    expect((await refresh(refreshToken)).status).toBe(401);
  });

  // Đầu vào: các chuỗi refresh token không tồn tại, quá dài hoặc chứa SQL injection
  // → gọi refresh → luôn trả 401 sạch sẽ và không lộ thông tin lỗi hệ thống.
  it('L2 an unknown or malformed refresh token is a clean 401', async () => {
    for (const t of ['deadbeef', 'x'.repeat(5000), "' OR 1=1 --"]) {
      const res = await refresh(t);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toMatch(LEAK);
    }
  });

  // Đầu vào: gửi đồng thời 10 request refresh bằng cùng MỘT refresh token, lặp lại `ITER` vòng
  // → gọi Promise.all(10 refresh) → tối đa chỉ có ĐÚNG 1 request nhận 200 và tối đa 1 token còn sống trong DB.
  it(`L6 the same refresh token used 10 times at once yields exactly ONE new session — ${ITER}x`, async () => {
    // Rủi ro: nếu rotateRefreshToken tách rời findFirst → kiểm tra revokedAt → update → issue,
    // nhiều request chạy song song sẽ cùng đọc thấy `revokedAt = null` trước khi ai kịp thu hồi,
    // dẫn đến 1 token bị đánh cắp đẻ ra nhiều phiên sống cùng lúc và không kích hoạt reuse detection.
    // Cách sửa chuẩn: dùng một câu lệnh nguyên tử `UPDATE ... SET revokedAt = now() WHERE tokenHash = $1
    // AND revokedAt IS NULL` và kiểm tra số dòng bị ảnh hưởng.
    const failures: unknown[] = [];
    for (let i = 0; i < ITER; i += 1) {
      const { user, refreshToken } = await session();
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => refresh(refreshToken)),
      );
      const hist = statusHistogram(responses);
      const live = await countRows(
        'RefreshToken',
        `"userId" = $1 AND "revokedAt" IS NULL`,
        [user.id],
      );
      if (hist[200] !== 1 || live > 1) {
        failures.push({ iteration: i, hist, liveTokens: live });
      }
    }
    expect(failures, 'one refresh token was turned into several live sessions').toEqual([]);
  });

  // Đầu vào: refresh token hợp lệ rồi gọi logout 2 lần liên tiếp, và gọi logout với token không tồn tại
  // → gọi logout → luôn trả 200 (idempotent và không tiết lộ token có tồn tại hay không), token sau đó không thể refresh (401).
  it('L4 logout revokes the token, is idempotent and silent about unknown tokens', async () => {
    const { refreshToken } = await session();
    const out = () =>
      call('post', '/api/v1/auth/logout', { brand: null }).send({ refreshToken });
    expect((await out()).status).toBe(200);
    expect((await out()).status).toBe(200);
    expect((await refresh(refreshToken)).status).toBe(401);
    expect(
      (await call('post', '/api/v1/auth/logout', { brand: null }).send({ refreshToken: 'nope' }))
        .status,
    ).toBe(200);
  });
});

// Nhóm test API lấy thông tin người dùng hiện tại (`GET /api/v1/auth/me`).
describe('me', () => {
  // Đầu vào: access token hợp lệ của user vừa tạo
  // → gọi GET /auth/me → trả 200 với đúng ID của người gọi.
  it('L0 returns the caller', async () => {
    const u = await createUser();
    const res = await call('get', '/api/v1/auth/me', { token: u.token, brand: null });
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(u.id);
  });

  // Đầu vào: access token vẫn còn chữ ký hợp lệ nhưng bản ghi user đã bị xóa khỏi DB
  // → gọi GET /auth/me → trả về 404 rõ ràng, không văng lỗi 500.
  it('L4 a valid token for a user deleted since it was issued answers 404, not 500', async () => {
    const u = await createUser();
    await pool.query(`DELETE FROM "User" WHERE id = $1`, [u.id]);
    expect(
      (await call('get', '/api/v1/auth/me', { token: u.token, brand: null })).status,
    ).toBe(404);
  });
});

// Nhóm test các quy tắc nghiệp vụ, bảo mật và tranh chấp đồng thời của luồng đặt lại mật khẩu.
describe('password reset', () => {
  // Helper gieo trực tiếp một reset token đã biết trước vào DB bằng cách lưu bản băm SHA-256
  // giống hệt logic của `requestPasswordReset`.
  //
  // Lưu ý múi giờ: `expiresAt` được tính trực tiếp bằng PostgreSQL (`now() AT TIME ZONE 'UTC'`),
  // không truyền JS Date vào vì cột này là `timestamp WITHOUT time zone` — node-pg sẽ serialize
  // Date theo múi giờ máy (+07:00) khiến giá trị lưu xuống bị lệch thêm 7 tiếng.
  async function plantResetToken(userId: string, expiresInSeconds = 3600) {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO "PasswordResetToken" (id, "userId", "tokenHash", "expiresAt")
       VALUES ($1, $2, $3, (now() AT TIME ZONE 'UTC') + make_interval(secs => $4))`,
      [crypto.randomUUID(), userId, sha256(token), expiresInSeconds],
    );
    return token;
  }

  const reset = (email: string, token: string, newPassword = 'NewPass#456') =>
    call('post', '/api/v1/auth/reset-password', { brand: null }).send({
      email,
      token,
      newPassword,
    });

  const requestReset = (email: string) =>
    call('post', '/api/v1/auth/request-password-reset', { brand: null }).send({ email });

  // Đầu vào: tài khoản hợp lệ kèm reset token còn hạn được gieo sẵn
  // → gọi reset → đổi mật khẩu thành công (200), đăng nhập mật khẩu mới được, mật khẩu cũ bị từ chối (401), và dùng lại token lần 2 bị báo 400.
  it('L0 a valid token sets the new password and can be used only once', async () => {
    const u = await createUser({ email: 'giang@example.com' });
    const token = await plantResetToken(u.id);

    expect((await reset(u.email, token)).status).toBe(200);
    expect((await login(u.email, 'NewPass#456')).status).toBe(200);
    expect((await login(u.email, u.password)).status).toBe(401);
    // Token chỉ có giá trị sử dụng duy nhất 1 lần
    expect((await reset(u.email, token, 'Other#789')).status).toBe(400);
  });

  // Đầu vào: reset token đã hết hạn từ 1 giây trước (`expiresInSeconds = -1`)
  // → gọi reset → bị từ chối với HTTP 400 và mã lỗi `EXPIRED_TOKEN`.
  it('L9 an expired token is refused with EXPIRED_TOKEN', async () => {
    const u = await createUser();
    // Hết hạn trước hiện tại 1 giây
    const token = await plantResetToken(u.id, -1);
    const res = await reset(u.email, token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EXPIRED_TOKEN');
  });

  // Đầu vào: token được cấp cho tài khoản kẻ tấn công (`attacker`), dùng để gửi yêu cầu đổi mật khẩu của nạn nhân (`victim`)
  // → gọi reset → bị từ chối 400 và mật khẩu cũ của nạn nhân vẫn đăng nhập bình thường.
  it("L3 a token issued for one account cannot reset another account's password", async () => {
    const victim = await createUser();
    const attacker = await createUser();
    const token = await plantResetToken(attacker.id);
    expect((await reset(victim.email, token)).status).toBe(400);
    expect((await login(victim.email, victim.password)).status).toBe(200);
  });

  // Đầu vào: một email đã có tài khoản và một email không tồn tại
  // → gọi requestReset cho cả hai → status và body trả về giống hệt nhau để chống dò tìm tài khoản.
  it('L8 request-password-reset answers identically for known and unknown emails (no enumeration)', async () => {
    await createUser({ email: 'known@example.com' });
    const known = await requestReset('known@example.com');
    const unknown = await requestReset('unknown@example.com');
    expect(known.status).toBe(unknown.status);
    expect(known.body).toEqual(unknown.body);
  });

  // Đầu vào: yêu cầu đặt lại mật khẩu cho một tài khoản có thật trong khi spy `console.log`
  // → gọi requestReset → tuyệt đối không in raw reset token ra server log (bảo vệ trước nguy cơ lộ log).
  it('L8 the reset token is never written to the server log', async () => {
    // Theo CLAUDE.md §6/§8: không bao giờ ghi log token, vì bất kỳ ai có quyền xem log hệ thống
    // đều có thể chiếm đoạt tài khoản vừa yêu cầu đặt lại mật khẩu.
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await createUser({ email: 'log@example.com' });
    await requestReset('log@example.com');
    const logged = logSpy.mock.calls.flat().join(' ');
    expect(logged).not.toMatch(/token=[0-9a-f]{64}/);
  });

  // Đầu vào: gửi song song 5 request reset dùng chung MỘT token với 5 mật khẩu khác nhau, lặp lại `ITER` vòng
  // → gọi Promise.all(5 reset) → chỉ đúng 1 request thành công (200), 4 request còn lại trả 400 (không trả 500).
  it(`L6 one reset token submitted 5 times at once changes the password ONCE; the rest get 400, not 500 — ${ITER}x`, async () => {
    const failures: unknown[] = [];
    for (let i = 0; i < ITER; i += 1) {
      const u = await createUser();
      const token = await plantResetToken(u.id);
      const responses = await Promise.all(
        Array.from({ length: 5 }, (_, k) => reset(u.email, token, `Race#${k}aaA`)),
      );
      const hist = statusHistogram(responses);
      if (hist[200] !== 1 || hist[400] !== 4) {
        failures.push({ iteration: i, hist });
      }
    }
    expect(failures).toEqual([]);
  });
});

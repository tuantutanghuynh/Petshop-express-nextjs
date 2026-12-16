// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
// Kiểm thử tranh chấp đồng thời (race condition) cho phiên đăng nhập và yêu cầu đặt lại mật khẩu
// dưới các thứ tự sự kiện bất lợi (audit 2026-12-13: T-1, T-9):
// - Khi một refresh token bị dùng lại (replay) đúng lúc token mới đang được ghi vào DB,
//   hệ thống vẫn phải phát hiện và thu hồi sạch toàn bộ phiên của người dùng.
// - Khi người dùng gửi nhiều yêu cầu đặt lại mật khẩu song song cùng lúc, cuối cùng chỉ còn
//   duy nhất 1 token đặt lại mật khẩu đang hoạt động trong DB.

import { afterEach, describe, expect, it } from 'vitest';
import { setMailTransportForTests } from '../../services/email.service';
import { issueRefreshToken } from '../../services/token.service';
import { runConcurrently } from './helpers/concurrency';
import { countRows, withTrigger } from './helpers/db';
import { createUser } from './helpers/factories';
import { call } from './helpers/http';

// Đặt lại mail transport giả lập sau mỗi test để không ảnh hưởng tới các test khác.
afterEach(() => setMailTransportForTests(null));

// Tiện ích tạm dừng một khoảng mili-giây để căn thời điểm tung request thứ hai vào giữa transaction đầu.
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Gọi API xoay vòng (refresh) phiên đăng nhập bằng `refreshToken`.
const refresh = (refreshToken: string) =>
  call('post', '/api/v1/auth/refresh', { brand: null })
    .send({ refreshToken })
    .then((r) => r);

// Nhóm kịch bản kiểm tra phát hiện replay refresh token khi các yêu cầu chồng chéo nhau về thời gian.
describe('a refresh token used twice', () => {
  // Bối cảnh: Người dùng có 1 refresh token hợp lệ. Gắn trigger làm chậm thao tác INSERT
  // vào bảng `RefreshToken` 0.4 giây để mở rộng cửa sổ tranh chấp.
  // Hành động: Gửi request refresh thứ nhất, đợi 150ms (khi token mới đang chờ ghi xong),
  // rồi gửi tiếp request replay dùng lại đúng token cũ qua `Promise.all`.
  // Kỳ vọng: Request đầu trả 200, request replay trả 401, không còn refresh token nào chưa thu hồi
  // (`revokedAt IS NULL` = 0), và ngay cả token mới vừa cấp cho request đầu cũng bị vô hiệu hoá (401).
  it('leaves no session alive, even when the replay lands while the new token is being written', async () => {
    // Chuẩn bị người dùng và refresh token ban đầu
    const user = await createUser();
    const token = await issueRefreshToken(user.id);

    // Mô phỏng request hợp lệ đang ghi token mới thì bị kẻ tấn công gửi replay cùng token cũ
    const [first, replay] = await withTrigger(
      'RefreshToken',
      'INSERT',
      'PERFORM pg_sleep(0.4)',
      async () => {
        const winner = refresh(token);
        await pause(150);
        // Chờ cả hai request hoàn tất đồng thời để quan sát kết quả tranh chấp
        return Promise.all([winner, refresh(token)]);
      },
    );

    // Kiểm tra phản hồi HTTP và đảm bảo toàn bộ phiên (kể cả token mới cấp) đều đã bị thu hồi
    expect(first.status).toBe(200);
    expect(replay.status).toBe(401);
    expect(await countRows('RefreshToken', '"revokedAt" IS NULL')).toBe(0);
    expect((await refresh(first.body.data.refreshToken)).status).toBe(401);
  });

  // Bối cảnh: Người dùng đã xoay vòng từ `old` sang `current`. Trigger làm chậm INSERT 0.4 giây.
  // Hành động: Request hợp lệ đang dùng `current` để gia hạn phiên thì sau 150ms kẻ tấn công
  // gửi replay với token cũ `old` song song qua `Promise.all`.
  // Kỳ vọng: Hệ thống đóng toàn bộ chuỗi phiên kể cả phiên đang được gia hạn dở dang (0 token sống).
  it('a replay also closes the session that is being renewed at that moment', async () => {
    // Chuẩn bị 2 thế hệ token: `old` (đã dùng) và `current` (đang hoạt động)
    const user = await createUser();
    const old = await issueRefreshToken(user.id);
    const current = (await refresh(old)).body.data.refreshToken as string;

    // Tung request replay bằng `old` ngay trong lúc `current` đang tạo token mới
    await withTrigger('RefreshToken', 'INSERT', 'PERFORM pg_sleep(0.4)', async () => {
      const renewing = refresh(current);
      await pause(150);
      return Promise.all([renewing, refresh(old)]);
    });

    // Không được phép còn bất kỳ refresh token nào chưa bị thu hồi
    expect(await countRows('RefreshToken', '"revokedAt" IS NULL')).toBe(0);
  });
});

// Nhóm kịch bản gửi nhiều yêu cầu đặt lại mật khẩu đồng thời cho cùng một tài khoản.
describe('asking for a reset link several times at once', () => {
  // Bối cảnh: Bật mock gửi mail (không gửi email thật), tạo user và gắn trigger làm chậm
  // INSERT vào bảng `PasswordResetToken` 0.1 giây để ép các request đụng độ nhau.
  // Hành động: Gửi 3 request `request-password-reset` đồng thời bằng `runConcurrently`.
  // Kỳ vọng: Cả 3 request đều trả về 200 (không lỗi 500 hay conflict) và trong DB chỉ tồn tại
  // duy nhất 1 `PasswordResetToken` hợp lệ cuối cùng.
  it('leaves one working link', async () => {
    // Giả lập transport gửi email để test chạy nhanh và không phụ thuộc SMTP ngoài
    setMailTransportForTests({ sendMail: async () => undefined });
    const user = await createUser({ email: 'lan@example.com' });

    // Bắn đồng thời 3 yêu cầu đặt lại mật khẩu khi thao tác INSERT bị làm chậm
    const { ok } = await withTrigger(
      'PasswordResetToken',
      'INSERT',
      'PERFORM pg_sleep(0.1)',
      () =>
        runConcurrently(3, () =>
          call('post', '/api/v1/auth/request-password-reset', { brand: null }).send({
            email: user.email,
          }),
        ),
    );

    // Xác nhận cả 3 lời gọi đều xử lý ổn định và DB chỉ giữ lại đúng 1 link đặt lại mật khẩu
    expect(ok.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await countRows('PasswordResetToken')).toBe(1);
  });
});

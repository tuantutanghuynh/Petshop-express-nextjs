// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử tích hợp (chạy trên DB thật) luồng quên mật khẩu và đặt lại mật khẩu qua email
 * (theo spec 2026-11-04).
 *
 * Lưu ý về cơ chế gửi email bất đồng bộ:
 * - API `request-password-reset` gửi email ở chế độ chạy nền (fire-and-forget) mà không chờ SMTP
 *   hoàn tất trước khi trả phản hồi, giúp thời gian trả lời giống hệt nhau dù email có tài khoản
 *   hay không (tránh bị dò tìm tài khoản qua timing).
 * - Vì vậy bộ test gắn một mail transport giả (`captureMail`) để ghi nhận và chờ thời điểm email
 *   được gửi đi.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteUrl } from '../../config/env';
import {
  setMailTransportForTests,
  type MailMessage,
} from '../../services/email.service';
import { logger } from '../../utils/logger';
import { call } from './helpers/http';
import { createUser } from './helpers/factories';

// Các hàm helper gọi nhanh API xác thực (không gắn thương hiệu cụ thể vì auth dùng chung toàn hệ thống).
const requestReset = (email: string) =>
  call('post', '/api/v1/auth/request-password-reset', { brand: null }).send({ email });

const resetPassword = (body: { email: string; token: string; newPassword: string }) =>
  call('post', '/api/v1/auth/reset-password', { brand: null }).send(body);

const login = (email: string, password: string) =>
  call('post', '/api/v1/auth/login', { brand: null }).send({ email, password });

const refresh = (refreshToken: string) =>
  call('post', '/api/v1/auth/refresh', { brand: null }).send({ refreshToken });

// Gắn mail transport giả để lưu lại mọi email gửi ra và cung cấp hàm `next()` chờ email đến.
function captureMail() {
  const sent: MailMessage[] = [];
  let arrived: () => void = () => undefined;

  setMailTransportForTests({
    sendMail: async (m) => {
      sent.push(m);
      arrived();
    },
  });

  // Nếu email đã đến trước lúc gọi `next()` thì resolve ngay; ngược lại chờ callback `arrived`.
  const next = () =>
    new Promise<MailMessage>((resolve) => {
      if (sent.length > 0) {
        resolve(sent[sent.length - 1]);
      } else {
        arrived = () => resolve(sent[sent.length - 1]);
      }
    });

  return { sent, next };
}

// Trích xuất giá trị query param `token` từ đường link đầu tiên tìm thấy trong nội dung text của email.
const tokenIn = (m: MailMessage) =>
  new URL(/https?:\/\/\S+/.exec(m.text)?.[0] ?? '').searchParams.get('token') ?? '';

// Đợi một khoảng ngắn để các tác vụ gửi mail / ghi log chạy nền kịp hoàn tất trước khi assert.
const settle = () => new Promise((r) => setTimeout(r, 100));

// Dọn dẹp mail transport giả và khôi phục toàn bộ mock/spy sau mỗi test để không ảnh hưởng test sau.
afterEach(() => {
  setMailTransportForTests(null);
  vi.restoreAllMocks();
});

// Nhóm test API yêu cầu gửi email đặt lại mật khẩu (`POST /api/v1/auth/request-password-reset`).
describe('request-password-reset sends the link by email', () => {
  // Đầu vào: tài khoản đã đăng ký hợp lệ
  // → yêu cầu đặt lại mật khẩu → nhận email chứa link hợp lệ, dùng token trong link đổi mật khẩu và đăng nhập thành công bằng mật khẩu mới.
  it('emails a working link to the account and the token resets the password', async () => {
    // Chuẩn bị dữ liệu và bật bộ hứng email giả
    const u = await createUser({ email: 'mai@example.com' });
    const mail = captureMail();

    // Gửi yêu cầu quên mật khẩu và chờ email chạy nền được gửi đi
    expect((await requestReset(u.email)).status).toBe(200);
    const m = await mail.next();

    // Kiểm tra người nhận và định dạng link đặt lại mật khẩu
    expect(m.to).toBe(u.email);
    expect(m.text).toContain(`${siteUrl}/dat-lai-mat-khau?token=`);

    // Dùng token tách từ email để đặt mật khẩu mới và xác nhận đăng nhập được
    expect(
      (await resetPassword({ email: u.email, token: tokenIn(m), newPassword: 'NewPass#456' }))
        .status,
    ).toBe(200);
    expect((await login(u.email, 'NewPass#456')).status).toBe(200);
  });

  // Đầu vào: một email đã có tài khoản và một email không tồn tại trong hệ thống
  // → gọi requestReset cho cả hai → không gửi email cho địa chỉ lạ, nhưng status và body trả về giống hệt nhau (chống dò tìm tài khoản).
  it('sends nothing for an unknown address and answers exactly the same', async () => {
    await createUser({ email: 'known@example.com' });
    const mail = captureMail();

    const known = await requestReset('known@example.com');
    await mail.next();

    const unknown = await requestReset('nobody@example.com');
    await settle();

    // Chỉ có đúng 1 email được gửi cho tài khoản tồn tại, phản hồi HTTP hoàn toàn giống nhau
    expect(mail.sent).toHaveLength(1);
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
  });

  // Đầu vào: máy chủ SMTP gặp sự cố (sendMail ném lỗi kết nối)
  // → gọi requestReset → API vẫn trả 200 cho người dùng, ghi log lỗi ở server nhưng tuyệt đối không để lộ token/link trong log.
  it('still answers 200 when the email cannot be sent, without logging the link', async () => {
    const u = await createUser({ email: 'smtpdown@example.com' });
    const errors = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    // Tạo promise để biết chính xác lúc transport giả ném lỗi trong tác vụ chạy nền
    let failed: () => void = () => undefined;
    const done = new Promise<void>((r) => {
      failed = r;
    });
    setMailTransportForTests({
      sendMail: async () => {
        failed();
        throw new Error('SMTP connection refused');
      },
    });

    // API không bị 500 dù SMTP chết
    expect((await requestReset(u.email)).status).toBe(200);
    await done;
    await settle();

    // Lỗi phải được ghi log để vận hành biết, nhưng nội dung log không được chứa token bí mật
    expect(errors).toHaveBeenCalled();
    expect(errors.mock.calls.flat().map(String).join(' ')).not.toMatch(/token=|[0-9a-f]{64}/);
  });
});

// Nhóm test các ràng buộc bảo mật khi thực hiện đặt lại mật khẩu (`POST /api/v1/auth/reset-password`).
describe('reset-password', () => {
  // Đầu vào: tài khoản đang có một phiên đăng nhập (refresh token) hoạt động ở nơi khác
  // → đặt lại mật khẩu bằng token hợp lệ → mọi phiên cũ bị đăng xuất (dùng refresh token cũ bị trả 401).
  it('signs every other session out', async () => {
    // Tạo user và lấy refresh token của phiên đang hoạt động (giả lập kẻ gian hoặc thiết bị cũ đang giữ phiên)
    const u = await createUser({ email: 'stolen@example.com' });
    const session = (await login(u.email, u.password)).body.data.refreshToken as string;
    const mail = captureMail();

    // Thực hiện đặt lại mật khẩu bằng token gửi qua email
    await requestReset(u.email);
    const m = await mail.next();
    expect(
      (await resetPassword({ email: u.email, token: tokenIn(m), newPassword: 'NewPass#456' }))
        .status,
    ).toBe(200);

    // Phiên cũ không thể làm mới token được nữa
    expect((await refresh(session)).status).toBe(401);
  });

  // Đầu vào: 11 lần liên tiếp gửi token sai từ cùng một địa chỉ IP (`X-Forwarded-For`)
  // → gọi resetPassword 11 lần → 10 lần đầu trả 400 (token sai), lần thứ 11 bị chặn rate-limit với mã 429.
  it('limits guessing to 10 tries per 15 minutes per visitor IP', async () => {
    const u = await createUser({ email: 'guess@example.com' });
    const statuses: number[] = [];

    for (let i = 0; i < 11; i += 1) {
      const res = await resetPassword({
        email: u.email,
        token: `wrong-${i}`,
        newPassword: 'NewPass#456',
      }).set('X-Forwarded-For', '203.0.113.77');
      statuses.push(res.status);
    }

    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử đơn vị cho dịch vụ tạo nội dung và gửi email (`email.service.ts`).
 * Mục tiêu:
 *  - Đảm bảo tên cửa hàng ("Woofle & Meowcaron") và các đường dẫn chứa `&` được escape đúng chuẩn HTML (`&amp;`).
 *  - Kiểm tra nội dung email đặt lại mật khẩu và email bản tin (xác nhận đăng ký, chào mừng) có đủ link, thời hạn và thông tin cần thiết.
 *  - Xác nhận hàm gửi email chuyển đúng người nhận và nội dung tới transport (dùng transport giả thay cho SMTP thật).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  newsletterConfirmEmail,
  newsletterWelcomeEmail,
  passwordResetEmail,
  sendNewsletterConfirm,
  sendPasswordReset,
  setMailTransportForTests,
  type MailMessage,
} from '../services/email.service';

// Đặt lại mail transport về mặc định sau mỗi test để transport giả không bị rò rỉ sang test khác.
afterEach(() => setMailTransportForTests(null));

const LINK = 'https://shop.example/dat-lai-mat-khau?token=abc123&email=an%40example.com';

// Nhóm kiểm thử kiểm tra việc escape ký tự `&` trong tên cửa hàng ở phần HTML của tất cả các mẫu email.
describe('shop name in the HTML part', () => {
  // Bối cảnh: tên cửa hàng là "Woofle & Meowcaron" chứa ký tự `&`
  // → Hành động: tạo từng mẫu email (đặt lại mật khẩu, xác nhận bản tin, chào mừng bản tin)
  // → Kết quả mong đợi: phần HTML phải ghi `Woofle &amp; Meowcaron` và không còn chứa `&` thô.
  it.each([
    ['password reset', () => passwordResetEmail(LINK)],
    ['newsletter confirm', () => newsletterConfirmEmail(LINK)],
    ['newsletter welcome', () => newsletterWelcomeEmail(LINK)],
  ])('is escaped in the %s email', (_name, build) => {
    const { html } = build();
    expect(html).toContain('Woofle &amp; Meowcaron');
    expect(html).not.toContain('Woofle & Meowcaron');
  });
});

// Nhóm kiểm thử mẫu email đặt lại mật khẩu (`passwordResetEmail`).
describe('passwordResetEmail', () => {
  // Bối cảnh: truyền vào đường dẫn đặt lại mật khẩu → Hành động: gọi `passwordResetEmail(LINK)`
  // → Kết quả mong đợi: tiêu đề có "đặt lại mật khẩu", phần text chứa đầy đủ link, thời hạn 60 phút và tên cửa hàng.
  it('carries the link, how long it lasts and who sent it', () => {
    const mail = passwordResetEmail(LINK);
    expect(mail.subject).toMatch(/đặt lại mật khẩu/i);
    expect(mail.text).toContain(LINK);
    expect(mail.text).toContain('60 phút');
    expect(mail.text).toContain('Woofle & Meowcaron');
  });

  // Bối cảnh: link chứa ký tự `&` phân tách tham số query (`?token=...&email=...`)
  // → Hành động: dựng nội dung HTML của email đặt lại mật khẩu
  // → Kết quả mong đợi: thuộc tính `href` escape `&` thành `&amp;` và không chứa `&email` thô.
  it('escapes the link inside the HTML version', () => {
    const { html } = passwordResetEmail(LINK);
    expect(html).toContain(
      'href="https://shop.example/dat-lai-mat-khau?token=abc123&amp;email=an%40example.com"',
    );
    expect(html).not.toContain('token=abc123&email');
  });
});

// Nhóm kiểm thử hàm gửi email đặt lại mật khẩu (`sendPasswordReset`) qua transport giả.
describe('sendPasswordReset', () => {
  // Bối cảnh: gắn transport giả thu lại toàn bộ email được gửi vào mảng `sent`
  // → Hành động: gọi `sendPasswordReset('an@example.com', LINK)`
  // → Kết quả mong đợi: gửi đúng 1 email tới đúng địa chỉ `an@example.com`, đúng tiêu đề và nội dung chứa link.
  it('hands the email to the transport for the right recipient', async () => {
    // Chuẩn bị transport giả để ghi nhận email thay vì kết nối SMTP thật
    const sent: MailMessage[] = [];
    setMailTransportForTests({
      sendMail: async (m) => {
        sent.push(m);
      },
    });

    // Gọi hàm gửi email đặt lại mật khẩu
    await sendPasswordReset('an@example.com', LINK);

    // Kiểm tra email đã được chuyển đúng người nhận và đầy đủ nội dung
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'an@example.com',
      subject: passwordResetEmail(LINK).subject,
    });
    expect(sent[0].text).toContain(LINK);
  });
});

const CONFIRM = 'https://shop.example/xac-nhan-dang-ky?token=abc&x=1';
const UNSUB = 'https://shop.example/huy-dang-ky?token=def&x=1';

// Nhóm kiểm thử các mẫu email và thao tác gửi cho tính năng đăng ký nhận bản tin (newsletter).
describe('newsletter emails', () => {
  // Bối cảnh: truyền link xác nhận đăng ký → Hành động: tạo email bằng `newsletterConfirmEmail(CONFIRM)`
  // → Kết quả mong đợi: tiêu đề có "xác nhận", phần text có link, thời hạn 48 giờ, tên shop; HTML escape `&` trong href.
  it('confirmation carries the link, its lifetime and the shop name', () => {
    const mail = newsletterConfirmEmail(CONFIRM);
    expect(mail.subject).toMatch(/xác nhận/i);
    expect(mail.text).toContain(CONFIRM);
    expect(mail.text).toContain('48 giờ');
    expect(mail.text).toContain('Woofle & Meowcaron');
    expect(mail.html).toContain('href="https://shop.example/xac-nhan-dang-ky?token=abc&amp;x=1"');
  });

  // Bối cảnh: truyền link hủy đăng ký → Hành động: tạo email chào mừng bằng `newsletterWelcomeEmail(UNSUB)`
  // → Kết quả mong đợi: cả bản text và HTML (đã escape `&amp;`) đều chứa link hủy đăng ký.
  it('welcome carries the unsubscribe link', () => {
    const mail = newsletterWelcomeEmail(UNSUB);
    expect(mail.text).toContain(UNSUB);
    expect(mail.html).toContain('href="https://shop.example/huy-dang-ky?token=def&amp;x=1"');
  });

  // Bối cảnh: gắn transport giả → Hành động: gọi `sendNewsletterConfirm('an@example.com', CONFIRM)`
  // → Kết quả mong đợi: transport nhận đúng 1 email gửi tới địa chỉ người đăng ký `an@example.com`.
  it('sends the confirmation to the subscriber', async () => {
    // Gắn transport giả ghi lại các email được gửi
    const sent: MailMessage[] = [];
    setMailTransportForTests({
      sendMail: async (m) => {
        sent.push(m);
      },
    });

    // Gọi hàm gửi email xác nhận đăng ký bản tin
    await sendNewsletterConfirm('an@example.com', CONFIRM);

    // Kiểm tra người nhận khớp với địa chỉ đã truyền
    expect(sent.map((m) => m.to)).toEqual(['an@example.com']);
  });
});

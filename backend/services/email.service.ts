// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 3/10] Xem: docs/REBUILD_INDEX.md
// Service dựng nội dung và gửi email hệ thống (spec 2026-11-04 đặt lại mật khẩu,
// spec 2026-11-07 newsletter). Nội dung email được tạo bởi các hàm thuần; việc gửi đi
// qua một transport duy nhất: dùng SMTP nếu có SMTP_HOST, môi trường development thì in ra
// console để thử luồng cục bộ, còn môi trường khác sẽ bỏ qua và chỉ log cảnh báo không kèm
// nội dung (vì link reset tương đương mật khẩu, không được lọt vào log dùng chung).
// Production không bao giờ chạy tới đây nếu thiếu SMTP vì bị chặn lúc khởi động (assertProductionConfig).

import nodemailer from 'nodemailer';
import { isDevelopment, isProduction, newsletterMail, smtp } from '../config/env';
import { CONFIRM_LINK_VALID_HOURS } from '../constants/newsletter';
import { logger } from '../utils/logger';

// Tên thương hiệu theo Brand guide v1.0 (ADR-023); chứa ký tự "&" nên phần HTML dùng SHOP_NAME_HTML.
export const SHOP_NAME = 'Woofle & Meowcaron';
// Khớp với thời hạn token đặt lại mật khẩu trong auth.controller.ts.
const RESET_LINK_VALID_MINUTES = 60;
const DEV_SENDER = `${SHOP_NAME} <no-reply@localhost>`;

export type MailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  headers?: Record<string, string>;
};

export type MailTransport = {
  sendMail: (message: MailMessage) => Promise<unknown>;
};

// Escape các ký tự đặc biệt trước khi nhúng chuỗi vào nội dung HTML của email.
export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SHOP_NAME_HTML = escapeHtml(SHOP_NAME);

// Dựng tiêu đề, bản text và bản HTML cho email đặt lại mật khẩu.
export function passwordResetEmail(
  link: string,
): { subject: string; text: string; html: string } {
  const subject = `Đặt lại mật khẩu — ${SHOP_NAME}`;
  const text = [
    'Xin chào,',
    '',
    'Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản này. Mở link sau để đặt mật khẩu mới:',
    link,
    '',
    `Link có hiệu lực trong ${RESET_LINK_VALID_MINUTES} phút và chỉ dùng được một lần.`,
    'Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu của bạn không thay đổi.',
    '',
    SHOP_NAME,
  ].join('\n');
  const href = escapeHtml(link);
  const html = `<p>Xin chào,</p>
<p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản này.</p>
<p><a href="${href}">Đặt mật khẩu mới</a></p>
<p>Nếu nút không mở được, chép link này vào trình duyệt:<br>${href}</p>
<p>Link có hiệu lực trong ${RESET_LINK_VALID_MINUTES} phút và chỉ dùng được một lần. Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu của bạn không thay đổi.</p>
<p>${SHOP_NAME_HTML}</p>`;

  return { subject, text, html };
}

let testTransport: MailTransport | null = null;
let smtpTransport: MailTransport | null = null;

// Cho phép test thay transport gửi mail thay vì mock nodemailer; truyền null để khôi phục mặc định.
export function setMailTransportForTests(transport: MailTransport | null): void {
  testTransport = transport;
}

const consoleTransport: MailTransport = {
  sendMail: async (m) => {
    logger.info({ to: m.to }, `${m.subject}\n${m.text}`);
  },
};

const droppingTransport: MailTransport = {
  sendMail: async (m) => {
    logger.warn({ subject: m.subject }, 'Email not sent (SMTP is not configured)');
  },
};

// Lấy transport cho email giao dịch (đặt lại mật khẩu, xác nhận/chào mừng newsletter).
function transport(): MailTransport {
  if (testTransport) {
    return testTransport;
  }

  if (!smtp.host) {
    if (isProduction) {
      throw new Error('SMTP is not configured');
    }
    return isDevelopment ? consoleTransport : droppingTransport;
  }

  // Khởi tạo một lần và tái sử dụng lại cấu hình SMTP (cổng 465 bật TLS ngay từ đầu).
  smtpTransport ??= nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
  });
  return smtpTransport;
}

// Gửi email chứa link đặt lại mật khẩu tới người dùng.
export async function sendPasswordReset(to: string, link: string): Promise<void> {
  await transport().sendMail({
    from: smtp.from ?? DEV_SENDER,
    to,
    ...passwordResetEmail(link),
  });
}

// Newsletter (spec 2026-11-07): dựng email xác nhận double opt-in kèm link xác nhận.
export function newsletterConfirmEmail(
  link: string,
): { subject: string; text: string; html: string } {
  const subject = `Xác nhận đăng ký nhận tin — ${SHOP_NAME}`;
  const text = [
    'Xin chào,',
    '',
    'Bạn (hoặc ai đó) vừa đăng ký nhận email mẹo chăm sóc và ưu đãi bằng địa chỉ này. Mở link sau để xác nhận:',
    link,
    '',
    `Link có hiệu lực trong ${CONFIRM_LINK_VALID_HOURS} giờ. Nếu bạn không đăng ký, hãy bỏ qua email này — bạn sẽ không nhận thêm thư nào.`,
    '',
    SHOP_NAME,
  ].join('\n');
  const href = escapeHtml(link);
  const html = `<p>Xin chào,</p>
<p>Bạn (hoặc ai đó) vừa đăng ký nhận email mẹo chăm sóc và ưu đãi bằng địa chỉ này.</p>
<p><a href="${href}">Xác nhận đăng ký</a></p>
<p>Nếu nút không mở được, chép link này vào trình duyệt:<br>${href}</p>
<p>Link có hiệu lực trong ${CONFIRM_LINK_VALID_HOURS} giờ. Nếu bạn không đăng ký, hãy bỏ qua email này — bạn sẽ không nhận thêm thư nào.</p>
<p>${SHOP_NAME_HTML}</p>`;

  return { subject, text, html };
}

// Dựng email chào mừng sau khi xác nhận newsletter, đính kèm link huỷ đăng ký.
export function newsletterWelcomeEmail(
  unsubscribeLink: string,
): { subject: string; text: string; html: string } {
  const subject = `Đăng ký nhận tin thành công — ${SHOP_NAME}`;
  const text = [
    'Cảm ơn bạn đã đăng ký!',
    '',
    'Bạn sẽ nhận mẹo chăm sóc thú cưng và ưu đãi mới từ chúng tôi.',
    'Muốn ngừng nhận thư, mở link sau:',
    unsubscribeLink,
    '',
    SHOP_NAME,
  ].join('\n');
  const href = escapeHtml(unsubscribeLink);
  const html = `<p>Cảm ơn bạn đã đăng ký!</p>
<p>Bạn sẽ nhận mẹo chăm sóc thú cưng và ưu đãi mới từ chúng tôi.</p>
<p>Muốn ngừng nhận thư: <a href="${href}">huỷ đăng ký</a>.</p>
<p>${SHOP_NAME_HTML}</p>`;

  return { subject, text, html };
}

// Gửi email xác nhận đăng ký nhận bản tin.
export async function sendNewsletterConfirm(to: string, link: string): Promise<void> {
  await transport().sendMail({
    from: smtp.from ?? DEV_SENDER,
    to,
    ...newsletterConfirmEmail(link),
  });
}

// Gửi email chào mừng kèm link huỷ đăng ký nhận bản tin.
export async function sendNewsletterWelcome(
  to: string,
  unsubscribeLink: string,
): Promise<void> {
  await transport().sendMail({
    from: smtp.from ?? DEV_SENDER,
    to,
    ...newsletterWelcomeEmail(unsubscribeLink),
  });
}

// Chiến dịch newsletter (spec 2026-11-10, ADR-025) dùng SMTP riêng (Brevo) để việc gửi
// hàng loạt không làm ảnh hưởng uy tín hoặc gây chặn địa chỉ gửi đơn hàng / đặt lại mật khẩu.
// Test vẫn dùng chung testTransport ở trên.
let newsletterSmtpTransport: MailTransport | null = null;

// Kiểm tra cấu hình SMTP riêng cho chiến dịch newsletter đã đầy đủ chưa.
export function isNewsletterMailConfigured(): boolean {
  return Boolean(newsletterMail.host && newsletterMail.from);
}

// Lấy transport riêng cho chiến dịch gửi bản tin hàng loạt.
function newsletterTransport(): MailTransport {
  if (testTransport) {
    return testTransport;
  }

  if (!isNewsletterMailConfigured()) {
    // Production không bao giờ đi vào nhánh này vì việc lên lịch bị từ chối khi thiếu cấu hình.
    if (isProduction) {
      throw new Error('Newsletter SMTP is not configured');
    }
    return isDevelopment ? consoleTransport : droppingTransport;
  }

  newsletterSmtpTransport ??= nodemailer.createTransport({
    host: newsletterMail.host,
    port: newsletterMail.port,
    secure: newsletterMail.port === 465,
    auth: newsletterMail.user
      ? { user: newsletterMail.user, pass: newsletterMail.pass }
      : undefined,
  });
  return newsletterSmtpTransport;
}

// Gửi một email thuộc chiến dịch newsletter qua SMTP riêng (kèm replyTo nếu có cấu hình).
export async function sendNewsletterMessage(message: {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}): Promise<void> {
  await newsletterTransport().sendMail({
    from: newsletterMail.from ?? DEV_SENDER,
    ...(newsletterMail.replyTo && { replyTo: newsletterMail.replyTo }),
    ...message,
  });
}

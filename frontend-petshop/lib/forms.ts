// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Các hàm kiểm tra và xử lý lỗi form dùng chung cho các trang khách hàng.
// Quy tắc kiểm tra phía client bám sát backend (backend/routes/auth.route.ts) để báo lỗi sớm trước khi gửi mạng;
// backend vẫn xác thực đầy đủ và trả mã 422 ánh xạ lại vào đúng các trường này.

import { isSameSitePath } from './safePath';

// Bản đồ lỗi theo tên trường dữ liệu của form.
export type FieldErrors = Record<string, string>;

// Xác định trang chuyển hướng an toàn sau khi đăng nhập.
// Chỉ cho phép đường dẫn nội bộ cùng site để chặn lỗi open redirect (ví dụ ?next=https://evil.example).
export function safeNext(raw: string | null | undefined): string {
  return raw && isSameSitePath(raw) ? raw : '/';
}

// Chuyển mảng chi tiết lỗi từ express-validator ([{ path, msg }]) thành thông báo đầu tiên của từng trường.
export function fieldErrors(details: unknown): FieldErrors {
  if (!Array.isArray(details)) {
    return {};
  }

  const out: FieldErrors = {};

  for (const d of details) {
    if (typeof d !== 'object' || d === null) {
      continue;
    }

    const { path, msg } = d as { path?: unknown; msg?: unknown };

    // Giữ lại thông báo lỗi đầu tiên cho mỗi trường để giao diện không bị rối.
    if (typeof path === 'string' && typeof msg === 'string' && !(path in out)) {
      out[path] = msg;
    }
  }

  return out;
}

// Biểu thức kiểm tra định dạng email và nhóm ký tự đặc biệt khớp với quy tắc mật khẩu ở backend.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SPECIAL = /[!@#$%^&*(),.?":{}|<>]/;

// Kiểm tra tính hợp lệ của email, trả về thông báo lỗi hoặc undefined nếu hợp lệ.
export function emailError(email: string): string | undefined {
  if (!email.trim()) {
    return 'Nhập email';
  }

  if (!EMAIL.test(email.trim())) {
    return 'Email không hợp lệ';
  }

  return undefined;
}

// Kiểm tra dữ liệu form đăng nhập.
export function validateLogin(v: { email: string; password: string }): FieldErrors {
  const errors: FieldErrors = {};
  const email = emailError(v.email);

  if (email) {
    errors.email = email;
  }

  if (!v.password) {
    errors.password = 'Nhập mật khẩu';
  }

  return errors;
}

// Kiểm tra độ mạnh mật khẩu theo đúng yêu cầu của backend (tối thiểu 8 ký tự, đủ hoa/thường/số/ký tự đặc biệt).
function passwordError(p: string): string | undefined {
  if (p.length < 8) {
    return 'Mật khẩu phải ít nhất 8 ký tự';
  }

  if (!/[A-Z]/.test(p)) {
    return 'Mật khẩu phải chứa ít nhất một chữ hoa';
  }

  if (!/[a-z]/.test(p)) {
    return 'Mật khẩu phải chứa ít nhất một chữ thường';
  }

  if (!/[0-9]/.test(p)) {
    return 'Mật khẩu phải chứa ít nhất một chữ số';
  }

  if (!SPECIAL.test(p)) {
    return 'Mật khẩu phải chứa ít nhất một ký tự đặc biệt';
  }

  return undefined;
}

// Kiểm tra dữ liệu form đăng ký tài khoản mới.
export function validateRegister(v: {
  email: string;
  fullName: string;
  password: string;
  confirmPassword: string;
}): FieldErrors {
  const errors: FieldErrors = {};
  const email = emailError(v.email);

  if (email) {
    errors.email = email;
  }

  if (!v.fullName.trim()) {
    errors.fullName = 'Nhập họ tên';
  }

  const password = passwordError(v.password);

  if (password) {
    errors.password = password;
  }

  if (v.confirmPassword !== v.password) {
    errors.confirmPassword = 'Xác nhận mật khẩu không khớp';
  }

  return errors;
}

// Kiểm tra form quên mật khẩu (/quen-mat-khau): chỉ cần xác thực địa chỉ email nhận liên kết.
export function validateForgotPassword(v: { email: string }): FieldErrors {
  const email = emailError(v.email);
  return email ? { email } : {};
}

// Kiểm tra form đặt lại mật khẩu (/dat-lai-mat-khau) theo quy tắc mật khẩu khi đăng ký.
// Dùng đúng tên trường `newPassword` của backend để lỗi 422 từ server gắn vào cùng ô nhập liệu.
export function validateResetPassword(v: {
  newPassword: string;
  confirmPassword: string;
}): FieldErrors {
  const errors: FieldErrors = {};
  const password = passwordError(v.newPassword);

  if (password) {
    errors.newPassword = password;
  }

  if (v.confirmPassword !== v.newPassword) {
    errors.confirmPassword = 'Xác nhận mật khẩu không khớp';
  }

  return errors;
}

// Sau khi gửi form bị lỗi, tự động focus vào ô nhập lỗi đầu tiên theo thứ tự trên form.
// Trên điện thoại ô lỗi thường nằm ngoài màn hình; focus giúp cuộn tới đúng ô đó và mở bàn phím.
// Với key dạng lồng nhau từ backend (ví dụ "shippingAddress.phone"), đối chiếu theo đoạn tên cuối cùng.
export function focusFirstError(form: HTMLFormElement, errors: FieldErrors): void {
  const names = new Set(Object.keys(errors).map((key) => key.split('.').pop()));

  for (const el of Array.from(form.elements)) {
    const name = el.getAttribute('name');

    if (name && names.has(name) && el instanceof HTMLElement) {
      el.focus();
      return;
    }
  }
}

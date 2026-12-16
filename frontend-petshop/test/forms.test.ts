// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  fieldErrors,
  safeNext,
  validateLogin,
  validateForgotPassword,
  validateRegister,
  validateResetPassword,
} from '../lib/forms';

/**
 * Kiểm thử các hàm tiện ích xử lý và kiểm tra hợp lệ (validation) form ở frontend:
 * - `safeNext`: chống lỗ hổng chuyển hướng mở (open redirect) sau khi đăng nhập.
 * - `fieldErrors`: chuyển đổi danh sách lỗi từ express-validator thành bản đồ lỗi theo từng trường.
 * - Các hàm `validate*`: kiểm tra dữ liệu đầu vào cho form đăng nhập, đăng ký, đặt lại và quên mật khẩu
 *   sao cho khớp quy tắc với backend.
 */

// Nhóm kịch bản kiểm thử lọc đường dẫn chuyển hướng sau đăng nhập (chống open redirect)
describe('safeNext', () => {
  // Bối cảnh: Đường dẫn nội bộ hợp lệ bắt đầu bằng dấu "/" (có hoặc không có query string).
  // Hành động: Gọi safeNext với các đường dẫn cùng tên miền.
  // Kết quả: Giữ nguyên đường dẫn ban đầu.
  it('keeps a same-site path', () => {
    expect(safeNext('/gio-hang')).toBe('/gio-hang');
    expect(safeNext('/san-pham/pate?x=1')).toBe('/san-pham/pate?x=1');
  });

  // Bối cảnh: Các chuỗi nguy hiểm hoặc không hợp lệ (URL ngoài, protocol-relative //, /\, javascript:, rỗng, null/undefined).
  // Hành động: Gọi safeNext với từng giá trị độc hại hoặc rỗng.
  // Kết quả: Từ chối toàn bộ và đưa về trang chủ "/".
  it('refuses anything that could leave the site (open redirect)', () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '',
      null,
      undefined,
    ]) {
      expect(safeNext(bad)).toBe('/');
    }
  });
});

// Nhóm kịch bản kiểm thử chuyển đổi lỗi chi tiết từ express-validator của backend
describe('fieldErrors', () => {
  // Bối cảnh: Backend trả về nhiều lỗi cho cùng một trường (ví dụ trường password có 2 lỗi liên tiếp).
  // Hành động: Gọi fieldErrors với mảng chi tiết lỗi.
  // Kết quả: Giữ lại thông báo lỗi đầu tiên của mỗi trường để hiển thị gọn gàng trên UI.
  it('maps express-validator details to the first message per field', () => {
    expect(
      fieldErrors([
        { path: 'password', msg: 'Mật khẩu phải ít nhất 8 ký tự' },
        { path: 'password', msg: 'Mật khẩu phải chứa ít nhất một chữ hoa' },
        { path: 'email', msg: 'Email không hợp lệ' },
      ]),
    ).toEqual({
      password: 'Mật khẩu phải ít nhất 8 ký tự',
      email: 'Email không hợp lệ',
    });
  });

  // Bối cảnh: Dữ liệu lỗi không đúng định dạng mong đợi (null, chuỗi thường, hoặc phần tử thiếu path/msg).
  // Hành động: Gọi fieldErrors với các đầu vào lạ.
  // Kết quả: Bỏ qua an toàn và trả về object rỗng {}, không ném exception.
  it('ignores details it does not understand', () => {
    expect(fieldErrors(null)).toEqual({});
    expect(fieldErrors('oops')).toEqual({});
    expect(fieldErrors([{ foo: 1 }])).toEqual({});
  });
});

// Nhóm kịch bản kiểm thử validation form đăng nhập
describe('validateLogin', () => {
  // Bối cảnh: Lần lượt thử dữ liệu trống, email sai định dạng và dữ liệu hợp lệ.
  // Hành động: Gọi validateLogin cho từng trường hợp.
  // Kết quả: Báo lỗi thiếu email/mật khẩu, báo lỗi định dạng email, và trả về {} khi hợp lệ.
  it('requires a plausible email and a password', () => {
    expect(validateLogin({ email: '', password: '' })).toEqual({
      email: 'Nhập email',
      password: 'Nhập mật khẩu',
    });
    expect(validateLogin({ email: 'abc', password: 'x' })).toEqual({
      email: 'Email không hợp lệ',
    });
    expect(validateLogin({ email: 'a@b.vn', password: 'x' })).toEqual({});
  });
});

// Nhóm kịch bản kiểm thử validation form đăng ký tài khoản
describe('validateRegister', () => {
  // Bộ dữ liệu đăng ký hợp lệ làm chuẩn để biến đổi trong từng test
  const ok = {
    email: 'a@b.vn',
    fullName: 'An',
    password: 'Abcdef1!',
    confirmPassword: 'Abcdef1!',
  };

  // Bối cảnh: Toàn bộ trường đăng ký thỏa mãn quy tắc của backend.
  // Hành động: Gọi validateRegister(ok).
  // Kết quả: Không có lỗi nào (trả về {}).
  it('accepts what the backend accepts', () => {
    expect(validateRegister(ok)).toEqual({});
  });

  // Bối cảnh: Mật khẩu lần lượt vi phạm từng điều kiện mạnh (độ dài, chữ hoa, chữ thường, chữ số, ký tự đặc biệt).
  // Hành động: Gọi validateRegister với từng mật khẩu yếu tương ứng.
  // Kết quả: Trả về đúng thông báo lỗi cho quy tắc mật khẩu bị vi phạm.
  it('applies the backend password rules', () => {
    expect(
      validateRegister({ ...ok, password: 'Ab1!', confirmPassword: 'Ab1!' }).password,
    ).toMatch(/8 ký tự/);
    expect(
      validateRegister({ ...ok, password: 'abcdef1!', confirmPassword: 'abcdef1!' }).password,
    ).toMatch(/chữ hoa/);
    expect(
      validateRegister({ ...ok, password: 'ABCDEF1!', confirmPassword: 'ABCDEF1!' }).password,
    ).toMatch(/chữ thường/);
    expect(
      validateRegister({ ...ok, password: 'Abcdefg!', confirmPassword: 'Abcdefg!' }).password,
    ).toMatch(/chữ số/);
    expect(
      validateRegister({ ...ok, password: 'Abcdefg1', confirmPassword: 'Abcdefg1' }).password,
    ).toMatch(/ký tự đặc biệt/);
  });

  // Bối cảnh: Mật khẩu xác nhận không trùng với mật khẩu đã nhập.
  // Hành động: Gọi validateRegister với confirmPassword khác.
  // Kết quả: Trả về lỗi ở trường confirmPassword chứa cụm từ "không khớp".
  it('checks the confirmation', () => {
    expect(
      validateRegister({ ...ok, confirmPassword: 'other' }).confirmPassword,
    ).toMatch(/không khớp/);
  });
});

// Trang /dat-lai-mat-khau: áp dụng cùng bộ quy tắc mật khẩu như khi đăng ký (khớp backend routes/auth.route.ts).
// Tên trường dùng `newPassword` giống body API backend để lỗi 422 từ server gắn đúng vào ô tương ứng.
describe('validateResetPassword', () => {
  // Bối cảnh: Người dùng nhập mật khẩu mới đủ mạnh và khớp nhau ở cả 2 ô.
  // Hành động: Gọi validateResetPassword.
  // Kết quả: Trả về object rỗng {} (hợp lệ).
  it('accepts a strong password typed twice', () => {
    expect(
      validateResetPassword({ newPassword: 'NewPass#456', confirmPassword: 'NewPass#456' }),
    ).toEqual({});
  });

  // Bối cảnh: Người dùng bỏ trống mật khẩu mới.
  // Hành động: Gọi validateResetPassword với chuỗi rỗng.
  // Kết quả: Có thông báo lỗi ở trường newPassword.
  it('asks for a password', () => {
    expect(
      validateResetPassword({ newPassword: '', confirmPassword: '' }).newPassword,
    ).toBeDefined();
  });

  // Bối cảnh: Mật khẩu mới không có chữ hoa.
  // Hành động: Gọi validateResetPassword với mật khẩu yếu.
  // Kết quả: Từ chối bằng đúng câu thông báo giống form đăng ký.
  it('refuses a weak password with the registration message', () => {
    expect(
      validateResetPassword({ newPassword: 'abcdefgh', confirmPassword: 'abcdefgh' })
        .newPassword,
    ).toBe('Mật khẩu phải chứa ít nhất một chữ hoa');
  });

  // Bối cảnh: Ô xác nhận mật khẩu lệch 1 ký tự so với mật khẩu mới.
  // Hành động: Gọi validateResetPassword.
  // Kết quả: Trả về lỗi không khớp ở trường confirmPassword.
  it('wants the confirmation to match', () => {
    expect(
      validateResetPassword({ newPassword: 'NewPass#456', confirmPassword: 'NewPass#457' }),
    ).toEqual({ confirmPassword: 'Xác nhận mật khẩu không khớp' });
  });
});

// Nhóm kịch bản kiểm thử validation form quên mật khẩu
describe('validateForgotPassword', () => {
  // Bối cảnh: Kiểm tra email hợp lệ, email rỗng và email thiếu phần tên miền.
  // Hành động: Gọi validateForgotPassword với từng giá trị.
  // Kết quả: Email hợp lệ trả về {}; email rỗng hoặc sai định dạng đều sinh lỗi ở trường email.
  it('needs a well-formed email, nothing else', () => {
    expect(validateForgotPassword({ email: 'an@example.com' })).toEqual({});
    expect(validateForgotPassword({ email: '' }).email).toBeDefined();
    expect(validateForgotPassword({ email: 'an@' }).email).toBeDefined();
  });
});

// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { focusFirstError } from '../lib/forms';

/**
 * Kiểm thử hàm `focusFirstError` trong thư viện xử lý form.
 * Trên điện thoại, ô nhập liệu đầu tiên bị lỗi thường bị khuất khỏi màn hình sau khi bấm gửi:
 * việc tự động focus vào ô đó giúp trình duyệt cuộn tới đúng vị trí và bật bàn phím cho người dùng.
 * Lưu ý: "đầu tiên" nghĩa là xuất hiện trước theo thứ tự DOM của form, không phụ thuộc thứ tự key trong object lỗi.
 */

// Hàm tiện ích gắn nhanh một thẻ <form> vào DOM để phục vụ các bài test
function form(html: string): HTMLFormElement {
  document.body.innerHTML = `<form>${html}</form>`;
  return document.querySelector('form')!;
}

// Nhóm kịch bản kiểm thử hành vi tự động focus vào ô lỗi đầu tiên
describe('focusFirstError', () => {
  // Bối cảnh: Form có thứ tự email -> password -> confirmPassword; object lỗi lại liệt kê confirmPassword trước password.
  // Hành động: Gọi focusFirstError với object lỗi đó.
  // Kết quả: Ô được focus phải là "password" (ô bị lỗi đứng trước trong form).
  it('focuses the first field in form order that has an error', () => {
    const f = form(
      '<input name="email"><input name="password"><input name="confirmPassword">',
    );
    focusFirstError(f, { confirmPassword: 'x', password: 'y' });
    expect(document.activeElement?.getAttribute('name')).toBe('password');
  });

  // Bối cảnh: Backend trả về đường dẫn lỗi lồng nhau kiểu "shippingAddress.phone", còn input chỉ đặt name="phone".
  // Hành động: Gọi focusFirstError với key lỗi dạng đường dẫn có dấu chấm.
  // Kết quả: Khớp được phần tên trường cuối cùng và focus đúng vào input "phone".
  it('matches backend paths like "shippingAddress.phone" to the input named "phone"', () => {
    const f = form('<input name="fullName"><input name="phone">');
    focusFirstError(f, { 'shippingAddress.phone': 'x' });
    expect(document.activeElement?.getAttribute('name')).toBe('phone');
  });

  // Bối cảnh: Form có ô email nhưng không có lỗi nào (object lỗi rỗng).
  // Hành động: Đưa focus về document.body rồi gọi focusFirstError(f, {}).
  // Kết quả: Không thay đổi focus, không có thẻ INPUT nào bị focus ngoài ý muốn.
  it('does nothing when there is no error', () => {
    const f = form('<input name="email">');
    (document.body as HTMLElement).focus();
    focusFirstError(f, {});
    expect(document.activeElement?.tagName).not.toBe('INPUT');
  });
});

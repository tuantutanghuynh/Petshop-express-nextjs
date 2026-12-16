// [Giai đoạn 11 — Frontend Test: Blog, Báo giá, Liên hệ & Bản tin] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử biểu mẫu liên hệ (`ContactForm`).
 * Đảm bảo khi backend trả về lỗi kiểm tra dữ liệu theo từng trường (HTTP 422 VALIDATION_ERROR),
 * form hiển thị thông báo lỗi cụ thể ngay tại trường bị sai và đưa focus vào ô đó thay vì chỉ báo lỗi chung chung.
 */
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContactForm } from '../components/contact/ContactForm';
import { cleanup, render, submit, type } from './helpers/render';

// Sau mỗi test: dọn DOM và khôi phục các hàm toàn cục đã stub (như `fetch`)
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

// Nhóm test kiểm tra hành vi gửi form và hiển thị lỗi validate từ máy chủ của ContactForm
describe('ContactForm', () => {
  // Đầu vào: backend trả về mã 422 kèm chi tiết lỗi ở trường `phone` ("Số điện thoại tối đa 30 ký tự")
  // -> hành động: điền tên, email, nội dung tin nhắn và gửi biểu mẫu
  // -> kết quả: hiển thị đúng lỗi tại `#f-phone-error`, chuyển focus vào ô `[name="phone"]` và không hiện câu lỗi chung "Dữ liệu không hợp lệ"
  it('shows a server validation error on its field, not as a bare "invalid data"', async () => {
    // Chuẩn bị phản hồi lỗi 422 từ server theo định dạng của express-validator
    const details = [
      {
        type: 'field',
        path: 'phone',
        msg: 'Số điện thoại tối đa 30 ký tự',
        location: 'body',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: null,
              meta: null,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Dữ liệu không hợp lệ',
                details,
              },
            }),
            { status: 422 },
          ),
      ),
    );

    // Render form, nhập dữ liệu cơ bản và bấm gửi
    const page = await render(h(ContactForm));
    await type(page, 'name', 'Hà');
    await type(page, 'email', 'ha@example.com');
    await type(page, 'message', 'Shop có pate không?');
    await submit(page);

    // Kiểm tra thông báo lỗi gắn đúng vào trường `phone`, con trỏ tự focus vào ô đó và ẩn thông báo lỗi chung
    expect(page.querySelector('#f-phone-error')?.textContent).toBe(
      'Số điện thoại tối đa 30 ký tự',
    );
    expect(document.activeElement).toBe(page.querySelector('[name="phone"]'));
    expect(page.textContent).not.toContain('Dữ liệu không hợp lệ');
  });
});

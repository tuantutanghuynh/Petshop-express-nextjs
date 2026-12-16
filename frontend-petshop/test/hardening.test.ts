// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountView } from '../components/account/AccountView';
import { AdminShell } from '../components/admin/shell/AdminShell';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { authFetch } from '../lib/adminAuth';
import { BACKEND_TIMEOUT_MS, apiFetch } from '../lib/apiClient';
import { login, type CookieJar } from '../lib/bff/session';
import { securedCookieOptions } from '../lib/bff/cookies';
import { securityHeaders } from '../lib/securityHeaders';
import { cleanup, render, settle } from './helpers/render';

/**
 * Kiểm thử tăng cường độ ổn định và bảo mật cho frontend (Audit wave 5 - 2026-12-13):
 * - Giới hạn thời gian chờ (timeout) khi backend bị treo hoặc đang khởi động lạnh (cold start).
 * - Xử lý đúng phản hồi 204 rỗng và phản hồi lỗi dị dạng trong `authFetch`.
 * - Ẩn/hiện nút tải thêm đơn hàng cũ theo đúng tổng số bản ghi.
 * - Chỉ hiển thị menu quản trị sau khi đã xác thực xong phiên đăng nhập admin.
 * - Màn hình báo lỗi hiển thị tiếng Việt, có mã lỗi để tra log và nút thử lại.
 * - Các HTTP security headers (X-Frame-Options, CSP Report-Only...) và cờ Secure cho cookie HTTPS.
 */

// Giả lập hook điều hướng của Next.js và CartProvider để render độc lập các component UI
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/san-pham',
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('../components/cart/CartProvider', () => ({
  useCart: () => ({ logout: async () => undefined }),
}));

// Hàm tiện ích tạo nhanh Response JSON và Response 200 thành công theo format chuẩn backend
const json = (status: number, body: unknown) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const ok = (data: unknown, meta: unknown = null) =>
  json(200, { data, meta, error: null });

// jsdom mặc định không cài đặt phương thức close() trên thẻ <dialog>, cần gán hàm rỗng để tránh lỗi
beforeEach(() => {
  HTMLDialogElement.prototype.close ??= () => undefined;
});

// Dọn dẹp DOM, khôi phục timer thật, biến toàn cục và biến môi trường sau mỗi test
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// Nhóm kịch bản kiểm thử hành vi timeout khi backend không phản hồi
describe('a backend that never answers', () => {
  // Bối cảnh: Cấu hình hằng số thời gian chờ tối đa BACKEND_TIMEOUT_MS.
  // Hành động: Kiểm tra giá trị BACKEND_TIMEOUT_MS.
  // Kết quả: Tối thiểu 60 giây để đủ thời gian cho dịch vụ trên Render thức dậy từ trạng thái ngủ.
  it('gives it longer than Render needs to wake up', () =>
    expect(BACKEND_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000));

  // Bối cảnh: Gọi apiFetch('/blog') nhưng fetch bị treo mãi mãi không trả về.
  // Hành động: Bật fake timers và tua nhanh thời gian vượt quá BACKEND_TIMEOUT_MS.
  // Kết quả: Promise bị reject với status 504 và mã lỗi BACKEND_TIMEOUT thay vì treo vĩnh viễn.
  it('makes a page read fail instead of waiting for ever', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));

    // Bắt lỗi vào biến outcome để kiểm tra sau khi tua đồng hồ giả
    const outcome = apiFetch('/blog').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(BACKEND_TIMEOUT_MS + 1);

    expect(await outcome).toMatchObject({ status: 504, code: 'BACKEND_TIMEOUT' });
  });

  // Bối cảnh: Lớp BFF chuyển tiếp yêu cầu đăng nhập cho khách nhưng backend timeout (TimeoutError).
  // Hành động: Gọi hàm login với fetch giả lập ném DOMException('timed out', 'TimeoutError').
  // Kết quả: Xác nhận fetch có truyền AbortSignal, gọi đúng 1 lần và trả về mã lỗi BACKEND_UNAVAILABLE.
  it('puts the same limit on calls relayed for a visitor', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('timed out', 'TimeoutError');
    });

    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const jar: CookieJar = { get: () => undefined, set: () => undefined };
    expect((await login(jar, {}, {})).body.error?.code).toBe('BACKEND_UNAVAILABLE');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

// Nhóm kịch bản kiểm thử cách `authFetch` (trang quản trị) diễn giải phản hồi HTTP
describe('authFetch answers', () => {
  // Bối cảnh: API xóa tài nguyên trả về HTTP 204 No Content (không có body).
  // Hành động: Gọi authFetch('/gallery/1', { method: 'DELETE' }).
  // Kết quả: Coi là thành công và trả về { data: null, meta: null, error: null }.
  it('treats an empty 204 as success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(204, null)));

    expect(await authFetch('/gallery/1', { method: 'DELETE' })).toEqual({
      data: null,
      meta: null,
      error: null,
    });
  });

  // Bối cảnh: Server trả về HTTP 429 (quá giới hạn tần suất) nhưng body không theo chuẩn { error: { code } }.
  // Hành động: Gọi authFetch('/gallery/1').
  // Kết quả: Không bao giờ hiểu nhầm là thành công; luôn gắn mã lỗi fallback BAD_RESPONSE.
  it('never reports success for a failed call, whatever its body looks like', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(429, { status: 'error', message: 'slow down' })),
    );

    expect((await authFetch('/gallery/1')).error?.code).toBe('BAD_RESPONSE');
  });
});

// Nhóm kịch bản kiểm thử phân trang danh sách đơn hàng của khách trên trang tài khoản
describe('my orders', () => {
  // Tạo danh sách n đơn hàng mẫu
  const orders = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${i}`,
      code: `NP-${i}`,
      createdAt: '2026-12-01T00:00:00Z',
      items: [],
      grandTotal: 1000,
      orderStatus: 'CONFIRMED',
      paymentStatus: 'UNPAID',
    }));

  // Render AccountView với 10 đơn ở trang 1 và tổng số đơn `total` do test truyền vào
  const show = async (total: number) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        (url.includes('/auth/me')
          ? ok({ id: 'u', email: 'a@b.vn' })
          : ok(orders(10), { page: 1, pageSize: 10, total })),
      ),
    );

    const el = await render(createElement(AccountView));
    await settle();
    return el.textContent ?? '';
  };

  // Bối cảnh: Trang 1 hiển thị 10 đơn hàng (pageSize = 10).
  // Hành động: Render với tổng số đơn là 10 (đã hết) và 11 (còn trang sau).
  // Kết quả: Chỉ hiển thị nút "Cũ hơn" khi tổng số đơn lớn hơn 10.
  it('offers older orders only when there are some', async () => {
    expect(await show(10)).not.toContain('Cũ hơn');
    expect(await show(11)).toContain('Cũ hơn');
  });
});

// Nhóm kịch bản kiểm thử ẩn giao diện điều hướng quản trị khi chưa xác thực xong phiên admin
describe('the admin menu', () => {
  // Bối cảnh: Request kiểm tra phiên /auth/me đang chờ phản hồi, chưa xác định người dùng có phải admin không.
  // Hành động: Render AdminShell lúc chưa có kết quả /auth/me, sau đó mới trả về user có role "admin".
  // Kết quả: Trước khi xác thực xong thì ẩn hoàn toàn menu ("Đơn hàng" và nút mở menu quản trị);
  //          chỉ sau khi /auth/me xác nhận role admin thì menu mới hiện ra.
  it('appears only once the session is confirmed', async () => {
    // Giữ lại hàm resolve của Promise /auth/me để chủ động quyết định thời điểm server phản hồi
    let answer: (r: Response) => void = () => undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        (url.includes('/auth/me')
          ? new Promise<Response>((r) => {
              answer = r;
            })
          : Promise.resolve(ok({ pending: 0 }))),
      ),
    );

    // Giai đoạn 1: Đang chờ xác thực -> menu quản trị không được phép lộ ra
    const el = await render(createElement(AdminShell, null, 'Nội dung'));
    expect(el.textContent).not.toContain('Đơn hàng');
    expect(el.querySelector('[aria-label="Mở menu quản trị"]')).toBeNull();

    // Giai đoạn 2: Server xác nhận phiên admin hợp lệ -> menu quản trị xuất hiện
    answer(ok({ email: 'admin@shop.vn', role: 'admin' }));
    await settle();
    expect(el.textContent).toContain('Đơn hàng');
    expect(el.querySelector('[aria-label="Mở menu quản trị"]')).not.toBeNull();
  });
});

// Nhóm kịch bản kiểm thử giao diện màn hình thông báo lỗi toàn cục (ErrorNotice)
describe('the error screen', () => {
  // Bối cảnh: Ứng dụng gặp lỗi runtime có mã digest "123456" và hàm callback thử lại `retry`.
  // Hành động: Render ErrorNotice và bấm vào nút thử lại.
  // Kết quả: Hiển thị thông báo lỗi bằng tiếng Việt, in mã digest để đối chiếu log và gọi hàm retry đúng 1 lần.
  it('speaks Vietnamese, offers a retry and shows the code for the log', async () => {
    const retry = vi.fn();
    const el = await render(
      createElement(ErrorNotice, { digest: '123456', retry, homeHref: '/' }),
    );

    expect(el.textContent).toContain('Trang này đang gặp sự cố');
    expect(el.textContent).toContain('123456');

    el.querySelector('button')?.click();
    expect(retry).toHaveBeenCalledOnce();
  });
});

// Nhóm kịch bản kiểm thử các HTTP Security Headers trả về cho trình duyệt
describe('security headers', () => {
  // Hàm lấy giá trị của một header theo tên ở chế độ production (dev = false) hoặc dev (dev = true)
  const value = (dev: boolean, key: string) =>
    securityHeaders(dev).find((h) => h.key === key)?.value ?? '';

  // Bối cảnh: Cấu hình header bảo mật ở môi trường production.
  // Hành động: Đọc các header X-Frame-Options, X-Content-Type-Options và Referrer-Policy.
  // Kết quả: Cấm nhúng iframe (DENY), cấm đoán kiểu MIME (nosniff) và giới hạn thông tin referrer.
  it('forbids framing, type guessing and leaking full addresses', () => {
    expect(value(false, 'X-Frame-Options')).toBe('DENY');
    expect(value(false, 'X-Content-Type-Options')).toBe('nosniff');
    expect(value(false, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  // Bối cảnh: Chính sách CSP hiện chạy ở chế độ giám sát (Report-Only) để không làm hỏng tính năng đột ngột.
  // Hành động: Kiểm tra header CSP ở chế độ production và development.
  // Kết quả: Không bật CSP chặn cứng; CSP-Report-Only cho phép ảnh từ Cloudinary và gọi API trực tiếp,
  //          chặn frame-ancestors, chỉ cho phép unsafe-eval ở môi trường next dev.
  it('only watches with the content policy for now, and allows the shop photos', () => {
    expect(value(false, 'Content-Security-Policy')).toBe('');

    const csp = value(false, 'Content-Security-Policy-Report-Only');
    expect(csp).toContain("default-src 'self'");
    // Cùng mục đích chống clickjacking như X-Frame-Options
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/img-src [^;]*https:\/\/res\.cloudinary\.com/);
    // Một số màn hình admin gọi trực tiếp đến origin của API backend
    expect(csp).toContain("connect-src 'self' http://api.test;");
    expect(csp).not.toContain('unsafe-eval');
    // Chế độ next dev cần unsafe-eval cho công cụ hỗ trợ phát triển / HMR
    expect(value(true, 'Content-Security-Policy-Report-Only')).toContain('unsafe-eval');
  });
});

// Nhóm kịch bản kiểm thử tự động bật thuộc tính Secure cho session cookie khi chạy qua HTTPS
describe('session cookies over HTTPS', () => {
  const plain = {
    httpOnly: true,
    secure: false,
    sameSite: 'lax',
    path: '/',
    maxAge: 60,
  } as const;

  // Bối cảnh: Request đi qua proxy có header x-forwarded-proto là "https" hoặc chuỗi nhiều proxy "https,http".
  // Hành động: Gọi securedCookieOptions với các giá trị proto HTTPS.
  // Kết quả: Bật `secure: true` cho mọi địa chỉ HTTPS (bao gồm cả bản preview).
  it('are Secure on any HTTPS address, previews included', () => {
    expect(securedCookieOptions(plain, 'https').secure).toBe(true);
    expect(securedCookieOptions(plain, 'https,http').secure).toBe(true);
  });

  // Bối cảnh: Chạy cục bộ trên http://localhost (proto là "http" hoặc null).
  // Hành động: Gọi securedCookieOptions với proto không phải HTTPS.
  // Kết quả: Giữ `secure: false` để cookie hoạt động ở local, nhưng nếu cấu hình gốc đã là `secure: true` thì vẫn giữ nguyên.
  it('still work on plain http://localhost', () => {
    expect(securedCookieOptions(plain, 'http').secure).toBe(false);
    expect(securedCookieOptions(plain, null).secure).toBe(false);
    expect(securedCookieOptions({ ...plain, secure: true }, null).secure).toBe(true);
  });
});

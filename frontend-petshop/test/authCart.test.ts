// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử tích hợp giữa luồng xác thực (đăng nhập / đăng ký) và ngữ cảnh giỏ hàng (CartProvider).
 *
 * Tại sao cần kiểm tra:
 * CartProvider tải dữ liệu giỏ hàng ngay khi khách vừa vào trang (lúc chưa đăng nhập, trạng thái là "signedOut").
 * Nếu sau khi đăng nhập hoặc đăng ký thành công mà giỏ hàng không được tải lại trước khi chuyển trang,
 * trang đích như `/dat-hang` sẽ nhận nhầm trạng thái "signedOut" và đẩy khách quay ngược về trang đăng nhập.
 */

import {
  createElement as h,
  startTransition,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginForm } from '../components/auth/LoginForm';
import { RegisterForm } from '../components/auth/RegisterForm';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { cleanup, render, settle, submit, type } from './helpers/render';

// Giả lập router của Next.js (hoisted để dùng được bên trong vi.mock)
const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

// Dọn dẹp DOM, stub toàn cục, mock và mảng ghi nhận trạng thái sau mỗi bài test
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  opened.length = 0;
});

// Lưu lại danh sách trạng thái `status` của CartProvider mà trang đích nhìn thấy khi mở lên
const opened: string[] = [];

// Component giả lập trang đích (ví dụ `/dat-hang`) chỉ đọc và ghi nhận trạng thái giỏ hàng
function NextPage() {
  const { status } = useCart();
  useEffect(() => {
    opened.push(status);
  }, [status]);
  return null;
}

// Giả lập cách hoạt động của Next.js router: gọi replace() sẽ chuyển sang trang đích
// bên trong một transition nhưng vẫn giữ nguyên cùng một CartProvider bao ngoài
function Site({ form }: { form: ReactNode }) {
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    nav.replace.mockImplementation(() => startTransition(() => setMoved(true)));
  }, []);
  return moved ? h(NextPage) : form;
}

// Giả lập máy chủ API: ban đầu chưa đăng nhập nên `/api/cart` trả về null;
// sau khi gọi `/api/auth/login` hoặc `/api/auth/register`, `/api/cart` trả về giỏ hàng hợp lệ
function installServer() {
  let signedIn = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/login' || url === '/api/auth/register') {
        signedIn = true;
      }
      const data =
        url === '/api/cart'
          ? (signedIn ? { items: [], subtotal: 0, hasIssues: false } : null)
          : {};
      return new Response(JSON.stringify({ data, meta: null, error: null }), {
        status: 200,
      });
    }),
  );
}

// Nhóm kịch bản kiểm tra: đăng nhập / đăng ký phải làm mới giỏ hàng xong trước khi chuyển sang trang đích
describe('signing in updates the cart before moving on', () => {
  // Bối cảnh: khách mở form đăng nhập với trang đích `/dat-hang` khi giỏ hàng ban đầu chưa đăng nhập
  // Hành động: nhập email, mật khẩu hợp lệ rồi gửi form đăng nhập
  // Mong đợi: điều hướng tới `/dat-hang` và trang đích chỉ thấy trạng thái giỏ hàng là `ready`
  it('login', async () => {
    // Chuẩn bị server giả lập và render form đăng nhập trong CartProvider
    installServer();
    const page = await render(
      h(CartProvider, null, h(Site, { form: h(LoginForm, { next: '/dat-hang' }) })),
    );
    await settle();

    // Nhập thông tin đăng nhập và submit form
    await type(page, 'email', 'khach@example.com');
    await type(page, 'password', 'Matkhau1!');
    await submit(page);

    // Kiểm tra đã chuyển đúng route đích và giỏ hàng đã ở trạng thái sẵn sàng (không bị `signedOut`)
    expect(nav.replace).toHaveBeenCalledWith('/dat-hang');
    expect(opened).toEqual(['ready']);
  });

  // Bối cảnh: khách mở form đăng ký với trang đích `/dat-hang` khi chưa đăng nhập
  // Hành động: điền đầy đủ họ tên, email, mật khẩu, xác nhận mật khẩu rồi gửi form đăng ký
  // Mong đợi: điều hướng tới `/dat-hang` và trang đích nhận ngay trạng thái giỏ hàng `ready`
  it('register', async () => {
    // Chuẩn bị server giả lập và render form đăng ký trong CartProvider
    installServer();
    const page = await render(
      h(CartProvider, null, h(Site, { form: h(RegisterForm, { next: '/dat-hang' }) })),
    );
    await settle();

    // Điền thông tin đăng ký tài khoản mới và submit form
    await type(page, 'fullName', 'Khách Thử');
    await type(page, 'email', 'khach@example.com');
    await type(page, 'password', 'Matkhau1!');
    await type(page, 'confirmPassword', 'Matkhau1!');
    await submit(page);

    // Kiểm tra đã chuyển tới `/dat-hang` và trang đích thấy giỏ hàng ở trạng thái `ready`
    expect(nav.replace).toHaveBeenCalledWith('/dat-hang');
    expect(opened).toEqual(['ready']);
  });
});

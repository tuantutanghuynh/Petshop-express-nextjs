// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Trang đăng nhập tài khoản khách hàng (/dang-nhap).
import type { Metadata } from 'next';
import { LoginForm } from '../../components/auth/LoginForm';
import { safeNext } from '../../lib/forms';

// Trang riêng tư: ẩn khỏi kết quả tìm kiếm (đồng thời đã chặn trong robots.txt).
export const metadata: Metadata = {
  title: 'Đăng nhập',
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<{
    next?: string | string[];
    'da-doi-mat-khau'?: string | string[];
  }>;
};

// Hiển thị biểu mẫu đăng nhập kèm thông báo khi người dùng vừa đặt lại mật khẩu thành công.
export default async function LoginPage({ searchParams }: Props) {
  const params = await searchParams;
  const next = params.next;

  // Nhận biết người dùng vừa được chuyển hướng từ /dat-lai-mat-khau sau khi đổi mật khẩu thành công.
  const notice =
    params['da-doi-mat-khau'] === '1'
      ? 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.'
      : undefined;

  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 md:px-6 py-8">
      <h1 className="mb-6 text-2xl font-extrabold">Đăng nhập</h1>
      <LoginForm
        next={safeNext(typeof next === 'string' ? next : undefined)}
        notice={notice}
      />
    </main>
  );
}

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Trang quên mật khẩu cho phép người dùng nhập email để nhận liên kết đặt lại mật khẩu.
import type { Metadata } from 'next';
import { ForgotPasswordForm } from '../../components/auth/ForgotPasswordForm';

// Trang riêng tư: chặn công cụ tìm kiếm lập chỉ mục (đồng thời cũng bị chặn trong robots.txt).
export const metadata: Metadata = {
  title: 'Quên mật khẩu',
  robots: { index: false, follow: false },
};

// Hiển thị biểu mẫu yêu cầu đặt lại mật khẩu qua email.
export default function ForgotPasswordPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 md:px-6 py-8">
      <h1 className="mb-2 text-2xl font-extrabold">Quên mật khẩu</h1>
      <p className="mb-6 text-muted">
        Nhập email bạn dùng để đăng ký, chúng tôi sẽ gửi link đặt mật khẩu mới.
      </p>
      <ForgotPasswordForm />
    </main>
  );
}

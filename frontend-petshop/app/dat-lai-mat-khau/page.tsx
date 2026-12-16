// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Trang đặt lại mật khẩu (/dat-lai-mat-khau): nhận token và email từ liên kết trong email để tạo mật khẩu mới.
import type { Metadata } from 'next';
import { ResetPasswordForm } from '../../components/auth/ResetPasswordForm';

// Trang riêng tư truy cập từ liên kết gửi qua email.
// Vì token nằm trực tiếp trên URL nên chặn gửi Referer ra trang/tài nguyên ngoài và không cho công cụ tìm kiếm lập chỉ mục.
export const metadata: Metadata = {
  title: 'Đặt lại mật khẩu',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Props = {
  searchParams: Promise<{
    token?: string | string[];
    email?: string | string[];
  }>;
};

// Lấy giá trị chuỗi đơn từ query param (bỏ qua nếu thiếu hoặc là mảng).
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');

// Component trang đặt mật khẩu mới, trích xuất email và token từ URL truyền vào form.
export default async function ResetPasswordPage({ searchParams }: Props) {
  const { token, email } = await searchParams;

  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 md:px-6 py-8">
      <h1 className="mb-6 text-2xl font-extrabold">Đặt mật khẩu mới</h1>
      <ResetPasswordForm email={one(email)} token={one(token)} />
    </main>
  );
}

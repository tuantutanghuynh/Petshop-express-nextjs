// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Trang đăng ký tài khoản khách hàng mới (/dang-ky).
import type { Metadata } from 'next';
import { RegisterForm } from '../../components/auth/RegisterForm';
import { safeNext } from '../../lib/forms';

// Trang riêng tư: ẩn khỏi kết quả tìm kiếm (đồng thời đã chặn trong robots.txt).
export const metadata: Metadata = {
  title: 'Đăng ký',
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<{ next?: string | string[] }>;
};

// Hiển thị biểu mẫu tạo tài khoản và truyền đường dẫn chuyển hướng an toàn sau khi đăng ký.
export default async function RegisterPage({ searchParams }: Props) {
  const { next } = await searchParams;

  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 md:px-6 py-8">
      <h1 className="mb-6 text-2xl font-extrabold">Tạo tài khoản</h1>
      <RegisterForm next={safeNext(typeof next === 'string' ? next : undefined)} />
    </main>
  );
}

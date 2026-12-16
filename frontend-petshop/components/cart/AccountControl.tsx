// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Nút điều hướng tới trang tài khoản khách hàng trên thanh đầu trang.
import Link from 'next/link';

// Hiển thị biểu tượng và chữ "Tài khoản" bên dưới (theo wireframe).
// Bản thân trang /tai-khoan tự nhắc khách chưa đăng nhập tiến hành đăng nhập, nên liên kết này dùng chung cho mọi người.
export function AccountControl() {
  return (
    <Link
      href="/tai-khoan"
      className="flex min-h-11 min-w-11 flex-col items-center justify-center rounded-card px-2 text-ink hover:bg-mint"
    >
      <span aria-hidden="true" className="text-xl leading-none">
        👤
      </span>
      <span className="text-xs font-bold">Tài khoản</span>
    </Link>
  );
}

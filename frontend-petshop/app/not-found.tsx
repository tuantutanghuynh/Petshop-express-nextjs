// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Trang báo lỗi 404 mặc định khi đường dẫn không hợp lệ hoặc trang gọi notFound().
import type { Metadata } from 'next';
import Link from 'next/link';

// Không cho công cụ tìm kiếm lập chỉ mục trang 404.
export const metadata: Metadata = {
  title: 'Không tìm thấy trang',
  robots: { index: false },
};

// Danh sách liên kết điều hướng nhanh giúp khách quay lại các trang chính.
const LINKS = [
  { href: '/', label: 'Trang chủ' },
  { href: '/san-pham', label: 'Xem sản phẩm' },
  { href: '/blog', label: 'Đọc kiến thức' },
];

// Xử lý mọi đường dẫn không tồn tại và lệnh gọi notFound(), luôn giữ nguyên HTTP status 404.
// Cố ý không đặt loading.tsx bên cạnh: màn hình loading sẽ mở phản hồi với mã 200 sớm, khiến
// sản phẩm không tồn tại trở thành "soft 404" đối với công cụ tìm kiếm.
export default function NotFound() {
  return (
    <main
      id="main"
      className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center"
    >
      <p aria-hidden="true" className="text-5xl">🐾</p>
      <h1 className="text-2xl leading-[1.3] font-extrabold text-ink">Không tìm thấy trang</h1>
      <p>Địa chỉ này không đúng, hoặc nội dung đã được gỡ xuống.</p>
      <ul className="flex flex-wrap justify-center gap-3">
        {LINKS.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="inline-flex min-h-11 items-center rounded-full border border-line px-5 font-bold text-ink hover:bg-mint"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

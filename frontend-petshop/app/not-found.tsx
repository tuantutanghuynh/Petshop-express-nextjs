import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Không tìm thấy trang', robots: { index: false } };

const LINKS = [
  { href: '/', label: 'Trang chủ' },
  { href: '/san-pham', label: 'Xem sản phẩm' },
  { href: '/blog', label: 'Đọc kiến thức' },
];

// Every unknown address and every notFound() call. The status stays a real 404. There is no
// loading.tsx next to it on purpose: a loading screen starts the answer with status 200, and an
// unknown product would then be a "soft 404" for search engines.
export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center">
      <p aria-hidden="true" className="text-5xl">🐾</p>
      <h1 className="text-2xl leading-[1.3] font-extrabold text-ink">Không tìm thấy trang</h1>
      <p>Địa chỉ này không đúng, hoặc nội dung đã được gỡ xuống.</p>
      <ul className="flex flex-wrap justify-center gap-3">
        {LINKS.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="inline-flex min-h-11 items-center rounded-full border border-line px-5 font-bold text-ink hover:bg-mint">{l.label}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

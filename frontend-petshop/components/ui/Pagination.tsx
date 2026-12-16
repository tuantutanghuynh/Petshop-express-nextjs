// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component phân trang hiển thị các liên kết trang thực (?page=N) thân thiện với SEO.

import Link from 'next/link';

// hrefFor tạo URL cho từng trang và giữ nguyên trạng thái bộ lọc (sort, q) — hàm listHref
// trong lib/catalogParams.ts bỏ qua trang 1 để trang đầu tiên luôn có duy nhất một địa chỉ.
type Props = {
  hrefFor: (page: number) => string;
  page: number;
  totalPages: number;
};

// Hiển thị thanh phân trang bằng link ?page=N (có thể crawl và chia sẻ), không dùng infinite scroll trên trang công khai.
export function Pagination({ hrefFor, page, totalPages }: Props) {
  if (totalPages <= 1) {
    return null;
  }

  // Chỉ giữ lại trang đầu, trang cuối và các trang liền kề trang hiện tại; khoảng nhảy ở giữa hiển thị dấu ba chấm.
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - page) <= 1,
  );
  const item = 'grid min-h-11 min-w-11 place-items-center rounded-full px-3 text-sm font-bold';

  return (
    <nav aria-label="Phân trang" className="mt-8">
      <ul className="flex flex-wrap items-center justify-center gap-2">
        {page > 1 && (
          <li>
            <Link
              className={`${item} border border-line`}
              href={hrefFor(page - 1)}
              rel="prev"
            >
              ‹ Trước
            </Link>
          </li>
        )}
        {pages.map((p, i) => (
          <li key={p} className="flex items-center gap-2">
            {i > 0 && p - pages[i - 1] > 1 && <span aria-hidden="true">…</span>}
            {p === page ? (
              <span aria-current="page" className={`${item} bg-brand-ink text-white`}>
                {p}
              </span>
            ) : (
              <Link
                className={`${item} border border-line`}
                href={hrefFor(p)}
                aria-label={`Trang ${p}`}
              >
                {p}
              </Link>
            )}
          </li>
        ))}
        {page < totalPages && (
          <li>
            <Link
              className={`${item} border border-line`}
              href={hrefFor(page + 1)}
              rel="next"
            >
              Sau ›
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}

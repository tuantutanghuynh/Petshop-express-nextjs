// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component thanh điều hướng đường dẫn (breadcrumb) hiển thị vị trí trang hiện tại.
import Link from 'next/link';
import type { Crumb } from '../../lib/seo/structuredData';

// Chuỗi đường dẫn hiển thị cho người dùng; trang cha sẽ xuất JSON-LD BreadcrumbList từ chính mảng crumbs này.
export function Breadcrumb({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Đường dẫn" className="text-sm text-muted">
      <ol className="flex flex-wrap items-center gap-x-1">
        {crumbs.map((c, i) => (
          <li key={`${c.name}-${i}`} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span aria-hidden="true">›</span>}
            {c.path ? (
              <Link
                href={c.path}
                className="inline-flex min-h-11 min-w-11 items-center justify-center hover:underline"
              >
                {c.name}
              </Link>
            ) : (
              // Tên sản phẩm có thể chứa chuỗi rất dài không khoảng trắng (SKU, URL): cho ngắt dòng tránh làm tràn trang.
              <span
                aria-current="page"
                className="min-w-0 font-bold [overflow-wrap:anywhere] text-ink"
              >
                {c.name}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

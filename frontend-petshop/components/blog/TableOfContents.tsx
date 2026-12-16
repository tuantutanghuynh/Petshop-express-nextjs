// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Mục lục bài viết tạo từ các thẻ tiêu đề H2, hỗ trợ cả dạng cột bên (desktop) và thu gọn (mobile).
import type { TocItem } from '../../lib/blog';

// Danh sách liên kết nhảy tới từng mục H2 trong bài viết.
function Links({ items }: { items: TocItem[] }) {
  return (
    <ol className="mt-2 list-decimal pl-5 text-sm">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={`#${item.id}`}
            className="inline-flex min-h-11 items-center text-brand-ink hover:underline"
          >
            {item.text}
          </a>
        </li>
      ))}
    </ol>
  );
}

// Hiển thị mục lục bài viết: trên desktop là thẻ cố định ở cột bên, trên điện thoại là <details> thu gọn ở đầu bài.
// Các liên kết luôn có sẵn trong HTML (không ẩn sau JavaScript) để tốt cho SEO và khả năng truy cập.
export function TableOfContents({
  items,
  variant,
}: {
  items: TocItem[];
  variant: 'side' | 'inline';
}) {
  // Ẩn mục lục nếu bài viết có ít hơn 2 đề mục
  if (items.length < 2) {
    return null;
  }

  // Biến thể inline dành cho màn hình nhỏ (thu gọn bằng thẻ <details>)
  if (variant === 'inline') {
    return (
      <details className="rounded-card border border-line p-4 lg:hidden">
        <summary className="min-h-11 cursor-pointer content-center font-bold text-ink">
          Mục lục
        </summary>
        <Links items={items} />
      </details>
    );
  }

  return (
    <nav
      aria-label="Mục lục"
      className="hidden rounded-card bg-surface p-5 shadow-card lg:block"
    >
      <b className="text-ink">Mục lục</b>
      <Links items={items} />
    </nav>
  );
}

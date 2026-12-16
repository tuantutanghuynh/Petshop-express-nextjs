// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Tạo danh sách breadcrumb hiển thị và JSON-LD cho trang danh mục / sản phẩm.

import { categoryPath, type Crumb } from './structuredData';

// Xây dựng đường dẫn dạng: Trang chủ › loài › nhóm › danh mục lá (› sản phẩm).
// Mục cuối cùng là trang hiện tại nên không có đường dẫn (áp dụng đồng nhất cho UI
// lẫn BreadcrumbList JSON-LD theo test/catalog.seo.test.ts).
export function categoryCrumbs(
  trail: { name: string; slug: string }[],
  current?: string,
): Crumb[] {
  const crumbs: Crumb[] = [
    { name: 'Trang chủ', path: '/' },
    ...trail.map((c) => ({ name: c.name, path: categoryPath(c.slug) })),
  ];

  // Nếu có tên trang hiện tại (ví dụ tên sản phẩm), gắn vào cuối không kèm path.
  if (current) {
    return [...crumbs, { name: current }];
  }

  // Ngược lại, bỏ path khỏi danh mục cuối cùng vì đó chính là trang đang xem.
  const last = crumbs.pop();
  return last ? [...crumbs, { name: last.name }] : crumbs;
}

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Xây dựng và duyệt cây danh mục thuộc nhánh thương hiệu của cửa hàng (xem test/categoryTree.test.ts).
// API GET /categories trả về danh sách phẳng của mọi storefront; file này lọc đúng nhánh của shop và sắp theo sortOrder.

import type { Category } from './types';

// Nút danh mục mở rộng thêm mảng danh mục con để biểu diễn dạng cây.
export type CategoryNode = Category & {
  children: CategoryNode[];
};

// Sắp xếp ưu tiên theo sortOrder tăng dần, nếu bằng nhau thì so theo tên tiếng Việt.
const order = (a: Category, b: Category) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'vi');

// Dựng cây danh mục bắt đầu từ danh mục gốc có slug tương ứng với rootSlug.
export function buildCategoryTree(all: Category[], rootSlug: string): CategoryNode[] {
  const root = all.find((c) => c.parentId === null && c.slug === rootSlug);

  if (!root) {
    return [];
  }

  // Mỗi danh mục chỉ có duy nhất một cha nên duyệt đệ quy từ gốc xuống sẽ không bị vòng lặp vô hạn.
  const build = (parentId: string): CategoryNode[] =>
    all
      .filter((c) => c.parentId === parentId)
      .sort(order)
      .map((c) => ({ ...c, children: build(c.id) }));

  return build(root.id);
}

// Trải phẳng toàn bộ cây danh mục thành mảng một chiều theo thứ tự duyệt trước (cha trước con sau).
export function flattenTree(nodes: CategoryNode[]): CategoryNode[] {
  return nodes.flatMap((n) => [n, ...flattenTree(n.children)]);
}

// Tìm đường dẫn từ danh mục cấp cao nhất (loài) tới danh mục có slug cần tìm để hiển thị breadcrumb.
// Trả về mảng rỗng nếu slug không tồn tại trong cây.
export function categoryTrail(nodes: CategoryNode[], slug: string): CategoryNode[] {
  for (const n of nodes) {
    if (n.slug === slug) {
      return [n];
    }

    const below = categoryTrail(n.children, slug);

    if (below.length > 0) {
      return [n, ...below];
    }
  }

  return [];
}

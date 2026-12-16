// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 1/2] Xem: docs/REBUILD_INDEX.md
// Các quy tắc và hàm hỗ trợ cho trang quản lý danh mục (/admin/danh-muc).
// Phía backend cũng kiểm tra cùng giới hạn; phần này giúp form chặn sớm các lựa chọn không hợp lệ.

import type { FieldErrors } from './forms';
import type { AdminCategory } from './types';

// Độ sâu tối đa của cây danh mục (tính từ gốc loài vật).
export const MAX_CATEGORY_DEPTH = 3;

export type AdminNode = AdminCategory & {
  depth: number;
  children: AdminNode[];
};

// Chuyển tên tiếng Việt sang slug URL (ví dụ: "Pate cho Mèo" → "pate-cho-meo").
// Bỏ dấu, đổi đ → d, thay ký tự khác bằng "-" và cắt tối đa 80 ký tự.
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

// Sắp xếp danh mục cùng cấp theo thứ tự ưu tiên (sortOrder), nếu bằng nhau thì theo tên tiếng Việt.
const order = (a: AdminCategory, b: AdminCategory) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'vi');

// Dựng cây danh mục phân cấp từ danh sách phẳng dựa theo slug của danh mục gốc.
export function buildAdminTree(
  rows: AdminCategory[],
  rootSlug: string,
): { root: AdminCategory | null; nodes: AdminNode[] } {
  const root = rows.find((r) => r.parentId === null && r.slug === rootSlug) ?? null;
  if (!root) {
    return { root: null, nodes: [] };
  }

  const build = (parentId: string, depth: number): AdminNode[] =>
    rows
      .filter((r) => r.parentId === parentId)
      .sort(order)
      .map((r) => ({ ...r, depth, children: build(r.id, depth + 1) }));

  return { root, nodes: build(root.id, 1) };
}

// Tính chiều cao lớn nhất của nhánh con bên dưới một nút danh mục.
export function subtreeHeightOf(node: AdminNode): number {
  return node.children.length === 0 ? 0 : 1 + Math.max(...node.children.map(subtreeHeightOf));
}

// Trải phẳng cây danh mục thành mảng theo thứ tự duyệt từ trên xuống dưới.
const flatten = (nodes: AdminNode[]): AdminNode[] =>
  nodes.flatMap((n) => [n, ...flatten(n.children)]);

// Gắn đường dẫn đầy đủ từ gốc loài cho từng nút (ví dụ: "Chó › Thức ăn"), cha đứng trước con.
const withPaths = (nodes: AdminNode[], prefix = ''): { node: AdminNode; path: string }[] =>
  nodes.flatMap((n) => {
    const path = prefix ? `${prefix} › ${n.name}` : n.name;
    return [{ node: n, path }, ...withPaths(n.children, path)];
  });

// Trả về danh sách danh mục cha hợp lệ khi tạo mới hoặc di chuyển một danh mục.
// Chỉ cho chọn gốc hoặc nút sao cho (độ sâu cha + 1 + chiều cao nhánh con) <= 3,
// đồng thời loại bỏ chính danh mục đang sửa và toàn bộ con cháu của nó.
export function parentOptions(
  nodes: AdminNode[],
  root: AdminCategory,
  editing: AdminNode | null,
): { id: string; label: string }[] {
  const height = editing ? subtreeHeightOf(editing) : 0;
  const banned = new Set(editing ? flatten([editing]).map((n) => n.id) : []);
  const fits = (depth: number) => depth + 1 + height <= MAX_CATEGORY_DEPTH;

  return [
    ...(fits(0) ? [{ id: root.id, label: `${root.name} (gốc)` }] : []),
    // Hiển thị nhãn theo đường dẫn đầy đủ vì cả Chó và Mèo đều có nhóm "Thức ăn".
    ...withPaths(nodes)
      .filter(({ node }) => !banned.has(node.id) && fits(node.depth))
      .map(({ node, path }) => ({ id: node.id, label: path })),
  ];
}

// Đổi vị trí một danh mục lên (-1) hoặc xuống (+1) trong danh sách anh em cùng cấp.
// Trả về null nếu đã ở đầu/cuối hoặc không tìm thấy id.
export function moveInSiblings(ids: string[], id: string, dir: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) {
    return null;
  }

  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// Tạo thông báo lý do không thể xóa danh mục khi vẫn còn dữ liệu phụ thuộc liên kết.
export function deleteBlockReason(c: AdminCategory['_count']): string | null {
  const parts = [
    c.children > 0 && `${c.children} danh mục con`,
    c.products > 0 && `${c.products} sản phẩm`,
    c.blogPosts > 0 && `${c.blogPosts} bài viết`,
    c.galleryItems > 0 && `${c.galleryItems} ảnh`,
  ].filter(Boolean);

  return parts.length > 0 ? `Còn ${parts.join(', ')}.` : null;
}

export type CategoryFormValues = {
  name: string;
  slug: string;
  description: string;
  parentId: string;
};

// Kiểm tra dữ liệu form danh mục khớp với giới hạn của backend/routes/category.route.ts
// để báo lỗi ngay trên từng trường nhập liệu.
export function validateCategoryForm(v: CategoryFormValues): FieldErrors {
  const errors: FieldErrors = {};
  const name = v.name.trim();

  if (name.length < 1 || name.length > 100) {
    errors.name = 'Nhập tên danh mục (tối đa 100 ký tự)';
  }
  if (!/^[a-z0-9-]{1,80}$/.test(v.slug)) {
    errors.slug = 'Slug chỉ gồm a-z, 0-9 và dấu - (tối đa 80 ký tự)';
  }
  if (v.description.length > 500) {
    errors.description = 'Mô tả tối đa 500 ký tự';
  }
  if (!v.parentId) {
    errors.parentId = 'Chọn danh mục cha';
  }

  return errors;
}

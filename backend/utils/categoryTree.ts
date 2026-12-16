// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 1/7] Xem: docs/REBUILD_INDEX.md
// Các hàm xử lý cây danh mục trong bộ nhớ: duyệt nhánh con, tính độ sâu, chiều cao và so sánh tập ID.
// Bảng danh mục chỉ có vài chục dòng nên tải toàn bộ (id, parentId) một lần rồi duyệt trong RAM sẽ đơn giản hơn SQL đệ quy.

// Liên kết cha - con tối giản của một danh mục dùng để dựng và duyệt cây.
export type Link = {
  id: string;
  parentId: string | null;
};

// Trả về danh sách gồm `rootId` và toàn bộ danh mục con cháu phía dưới.
export function categorySubtreeIds(all: Link[], rootId: string): string[] {
  // Gom danh sách con trực tiếp theo từng parentId để duyệt BFS nhanh.
  const children = new Map<string, string[]>();
  for (const c of all) {
    if (c.parentId) {
      children.set(c.parentId, [...(children.get(c.parentId) ?? []), c.id]);
    }
  }

  // Dùng `seen` để chặn vòng lặp vô hạn nếu dữ liệu có parentId trỏ vòng do sửa tay.
  const out: string[] = [];
  const seen = new Set<string>();
  const queue = [rootId];

  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(id);
    queue.push(...(children.get(id) ?? []));
  }

  return out;
}

// Menu chỉ hiển thị tối đa 3 cấp dưới gốc thương hiệu (loài → nhóm → lá), không cho cây sâu hơn (ADR-017).
export const MAX_CATEGORY_DEPTH = 3;

// Tính số cấp từ `rootId` đến `id` (gốc là 0); trả về -1 nếu `id` không nằm dưới `rootId`.
export function categoryDepth(all: Link[], id: string, rootId: string): number {
  const parentOf = new Map(all.map((c) => [c.id, c.parentId]));
  let current: string | null | undefined = id;

  // Giới hạn số bước duyệt theo tổng số dòng để tránh treo khi dữ liệu bị vòng lặp parentId.
  for (let depth = 0; depth <= all.length; depth += 1) {
    if (current === rootId) {
      return depth;
    }
    if (!current) {
      return -1;
    }
    current = parentOf.get(current);
  }

  return -1;
}

// Tính chiều cao nhánh con bên dưới `id` (nút lá có chiều cao 0).
export function subtreeHeight(
  all: Link[],
  id: string,
  seen: ReadonlySet<string> = new Set(),
): number {
  // Lưu đường đi đã qua vào `path` để dừng đệ quy nếu gặp vòng lặp parentId, tránh tràn stack.
  const path = new Set(seen).add(id);
  const children = all.filter((c) => c.parentId === id && !path.has(c.id));

  return children.length === 0
    ? 0
    : 1 + Math.max(...children.map((c) => subtreeHeight(all, c.id, path)));
}

// Kiểm tra `ids` có chứa chính xác từng phần tử của `expected` (không trùng lặp, không xét thứ tự).
export function sameMembers(ids: string[], expected: string[]): boolean {
  const set = new Set(ids);
  return set.size === ids.length &&
    ids.length === expected.length &&
    expected.every((id) => set.has(id));
}

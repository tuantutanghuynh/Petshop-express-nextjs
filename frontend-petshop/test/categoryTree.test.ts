// [Giai đoạn 9 — Frontend Test: Cây danh mục, Mega Menu, Hero & Settings] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm dựng và duyệt cây danh mục trong `lib/categoryTree.ts`.
 * Danh mục cửa hàng được tổ chức dạng cây phân cấp dưới nút gốc thương hiệu (ví dụ: Chó -> Thức ăn -> Hạt cho chó)
 * để phục vụ menu, breadcrumb và sitemap; đồng thời tách biệt hoàn toàn danh mục của cửa hàng khác dùng chung bảng dữ liệu.
 */
import { describe, expect, it } from 'vitest';
import {
  buildCategoryTree,
  categoryTrail,
  flattenTree,
} from '../lib/categoryTree';
import type { Category } from '../lib/types';

// Hàm trợ giúp tạo nhanh một đối tượng danh mục mẫu với id, parentId và thứ tự sắp xếp sortOrder
const cat = (
  id: string,
  parentId: string | null,
  sortOrder = 0,
): Category => ({
  id,
  parentId,
  slug: id,
  name: id,
  description: null,
  sortOrder,
});

// Tập dữ liệu phẳng giả lập kết quả trả về từ database, gồm 2 cửa hàng độc lập: `petshop` và `gom-su`
const all = [
  cat('petshop', null),
  cat('gom-su', null),
  cat('gom-child', 'gom-su'),
  cat('meo', 'petshop', 1),
  cat('cho', 'petshop', 0),
  cat('cho-thuc-an', 'cho'),
  cat('hat-cho-cho', 'cho-thuc-an', 1),
  cat('pate-cho-cho', 'cho-thuc-an', 0),
];

// Nhóm test kiểm tra hàm dựng cây danh mục theo nút gốc cửa hàng và thứ tự sortOrder
describe('buildCategoryTree', () => {
  const tree = buildCategoryTree(all, 'petshop');

  // Đầu vào: danh sách phẳng có nhiều cấp cha-con và giá trị sortOrder không theo thứ tự mảng
  // -> gọi buildCategoryTree -> lồng đúng nút con dưới nút cha và sắp xếp tăng dần theo sortOrder
  it('nests children under their parents in sortOrder', () => {
    expect(tree.map((n) => n.slug)).toEqual(['cho', 'meo']);
    expect(tree[0].children[0].children.map((n) => n.slug)).toEqual([
      'pate-cho-cho',
      'hat-cho-cho',
    ]);
  });

  // Đầu vào: dữ liệu có lẫn danh mục của cửa hàng `gom-su` và thử gọi với rootId không tồn tại ('nope')
  // -> gọi buildCategoryTree -> không đưa danh mục cửa hàng khác vào cây và trả về mảng rỗng nếu root không tồn tại
  it('leaves other storefronts out and returns [] for an unknown root', () => {
    expect(flattenTree(tree).some((n) => n.slug.startsWith('gom'))).toBe(false);
    expect(buildCategoryTree(all, 'nope')).toEqual([]);
  });
});

// Nhóm test kiểm tra hàm làm phẳng cây (`flattenTree`) và hàm tìm đường dẫn từ gốc đến một danh mục (`categoryTrail`)
describe('flattenTree / categoryTrail', () => {
  const tree = buildCategoryTree(all, 'petshop');

  // Đầu vào: cây danh mục của `petshop`
  // -> gọi flattenTree -> liệt kê đầy đủ mọi nút theo thứ tự duyệt sâu ưu tiên nút cha trước (pre-order)
  it('lists every node, parents first', () => {
    expect(flattenTree(tree).map((n) => n.slug)).toEqual([
      'cho',
      'cho-thuc-an',
      'pate-cho-cho',
      'hat-cho-cho',
      'meo',
    ]);
  });

  // Đầu vào: slug của danh mục lá ('hat-cho-cho'), danh mục cấp 1 ('meo') và danh mục thuộc cửa hàng khác ('gom-child')
  // -> gọi categoryTrail -> trả về mảng đường dẫn từ cấp loài thú cưng đến danh mục đích, hoặc [] nếu không thuộc cây
  it('gives the path from the species down to the category', () => {
    expect(categoryTrail(tree, 'hat-cho-cho').map((n) => n.slug)).toEqual([
      'cho',
      'cho-thuc-an',
      'hat-cho-cho',
    ]);
    expect(categoryTrail(tree, 'meo').map((n) => n.slug)).toEqual(['meo']);
    expect(categoryTrail(tree, 'gom-child')).toEqual([]);
  });
});

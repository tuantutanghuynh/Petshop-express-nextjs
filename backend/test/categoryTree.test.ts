// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm tiện ích xử lý cây danh mục sản phẩm (`utils/categoryTree`).
 *
 * Mục đích:
 * - Đảm bảo bộ lọc danh mục lấy đủ danh mục hiện tại cùng toàn bộ danh mục con cháu ở mọi cấp
 *   (ví dụ: Chó → Thức ăn → Hạt cho chó), không chỉ dừng ở con trực tiếp.
 * - Đảm bảo các quy tắc quản trị danh mục: đo đúng độ sâu so với gốc, đo đúng chiều cao cây con,
 *   và kiểm tra danh sách sắp xếp lại chứa đúng tập anh em (không thiếu, không thừa, không trùng).
 * - Đảm bảo mọi hàm duyệt cây đều dừng an toàn, không treo hay tràn stack nếu dữ liệu `parentId`
 *   trong DB bị lỗi trỏ vòng (cycle).
 */
import { describe, expect, it } from 'vitest';
import {
  categoryDepth,
  categorySubtreeIds,
  sameMembers,
  subtreeHeight,
} from '../utils/categoryTree';

// Cây danh mục mẫu dùng chung cho các test:
// root
// ├── cho
// │   └── cho-thuc-an
// │       └── hat-cho-cho
// └── meo
// other (nhánh gốc tách biệt, không thuộc root)
const rows = [
  { id: 'root', parentId: null },
  { id: 'cho', parentId: 'root' },
  { id: 'cho-thuc-an', parentId: 'cho' },
  { id: 'hat-cho-cho', parentId: 'cho-thuc-an' },
  { id: 'meo', parentId: 'root' },
  { id: 'other', parentId: null },
];

// Nhóm test hàm lấy danh sách ID của danh mục và toàn bộ con cháu bên dưới nó.
describe('categorySubtreeIds', () => {
  // Đầu vào: cây danh mục mẫu và ID 'cho' / 'root'
  // → gọi categorySubtreeIds → trả về chính danh mục đó đứng đầu cùng toàn bộ con cháu mọi cấp.
  it('returns the category and every descendant, root first', () => {
    expect(categorySubtreeIds(rows, 'cho')).toEqual([
      'cho',
      'cho-thuc-an',
      'hat-cho-cho',
    ]);
    expect(categorySubtreeIds(rows, 'root').sort()).toEqual([
      'cho',
      'cho-thuc-an',
      'hat-cho-cho',
      'meo',
      'root',
    ]);
  });

  // Đầu vào: danh mục lá không có con ('hat-cho-cho')
  // → gọi categorySubtreeIds → trả về mảng chỉ gồm duy nhất ID của chính nó.
  it('returns just the id for a leaf', () => {
    expect(categorySubtreeIds(rows, 'hat-cho-cho')).toEqual(['hat-cho-cho']);
  });

  // Đầu vào: dữ liệu lỗi có vòng lặp cha-con (a ↔ b)
  // → gọi categorySubtreeIds('a') → duyệt mỗi nút 1 lần rồi dừng, không bị lặp vô hạn.
  it('stops on a parent loop instead of running forever', () => {
    const loop = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(categorySubtreeIds(loop, 'a')).toEqual(['a', 'b']);
  });
});

// Nhóm test quy tắc quản trị danh mục (spec 2026-10-20 admin categories):
// cây danh mục không được vượt quá 3 cấp dưới danh mục gốc của thương hiệu,
// nên cần tính chính xác độ sâu (categoryDepth) và chiều cao cây con (subtreeHeight).
describe('categoryDepth / subtreeHeight', () => {
  // Đầu vào: các nút ở nhiều tầng khác nhau so với gốc 'root'
  // → gọi categoryDepth → trả về đúng số cấp bên dưới gốc (0, 1, 3) và -1 nếu không thuộc cây gốc.
  it('counts levels below the root', () => {
    expect(categoryDepth(rows, 'root', 'root')).toBe(0);
    expect(categoryDepth(rows, 'cho', 'root')).toBe(1);
    expect(categoryDepth(rows, 'hat-cho-cho', 'root')).toBe(3);
    expect(categoryDepth(rows, 'other', 'root')).toBe(-1);
  });

  // Đầu vào: dữ liệu bị vòng lặp cha-con (a ↔ b) không bao giờ chạm tới 'root'
  // → gọi categoryDepth → phát hiện vòng lặp và trả về -1 thay vì treo.
  it('gives -1 for a parent loop instead of hanging', () => {
    expect(
      categoryDepth(
        [
          { id: 'a', parentId: 'b' },
          { id: 'b', parentId: 'a' },
        ],
        'a',
        'root',
      ),
    ).toBe(-1);
  });

  // Đầu vào: các danh mục ở vị trí lá, nhánh giữa và gốc
  // → gọi subtreeHeight → trả về đúng số tầng con treo bên dưới (lá = 0, cho = 2, root = 3).
  it('measures how many levels hang below a category', () => {
    expect(subtreeHeight(rows, 'hat-cho-cho')).toBe(0);
    expect(subtreeHeight(rows, 'cho')).toBe(2);
    expect(subtreeHeight(rows, 'root')).toBe(3);
  });
});

// Nhóm test hàm so sánh hai tập ID (dùng khi admin sắp xếp lại thứ tự các danh mục cùng cấp).
describe('sameMembers', () => {
  // Đầu vào: các cặp mảng khác thứ tự, thiếu phần tử, dư phần tử hoặc lặp phần tử
  // → gọi sameMembers → chỉ trả true khi hai mảng chứa đúng cùng tập phần tử (không phân biệt thứ tự).
  it('accepts the same ids in any order and refuses missing, extra or repeated ids', () => {
    expect(sameMembers(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameMembers(['a'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'b', 'c'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'a'], ['a', 'b'])).toBe(false);
  });
});

// Nhóm test tình huống dữ liệu lưu trong DB bị lỗi vòng lặp cho hàm subtreeHeight.
describe('a loop in stored data', () => {
  // Đầu vào: dữ liệu lỗi có vòng lặp (a ↔ b)
  // → gọi subtreeHeight(loop, 'a') → dừng đệ quy an toàn và trả về 1 thay vì tràn stack.
  it('subtreeHeight stops instead of overflowing the stack', () => {
    const loop = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(subtreeHeight(loop, 'a')).toBe(1);
  });
});

// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các hàm xử lý danh mục ở trang `/admin/danh-muc` (`lib/adminCategories.ts`).
 *
 * Mục đích:
 * - Đảm bảo các quy tắc nghiệp vụ của màn hình quản lý danh mục (spec 2026-10-20):
 *   tạo slug chuẩn từ tên tiếng Việt, giới hạn cây tối đa 3 cấp, đổi thứ tự lên/xuống
 *   trong cùng cấp cha, hiển thị lý do rõ ràng khi không thể xoá danh mục và kiểm tra
 *   dữ liệu form khớp với quy định phía server.
 */

import { describe, expect, it } from 'vitest';
import {
  buildAdminTree,
  deleteBlockReason,
  moveInSiblings,
  parentOptions,
  slugify,
  validateCategoryForm,
} from '../lib/adminCategories';
import type { AdminCategory } from '../lib/types';

// Bộ đếm mặc định bằng 0 cho các quan hệ phụ thuộc của danh mục.
const zero = {
  products: 0,
  blogPosts: 0,
  galleryItems: 0,
  children: 0,
};

// Helper tạo nhanh một bản ghi danh mục mẫu với id, parentId và sortOrder.
const row = (id: string, parentId: string | null, sortOrder = 0): AdminCategory => ({
  id,
  parentId,
  slug: id,
  name: id,
  description: null,
  sortOrder,
  _count: zero,
});

// Dữ liệu phẳng mô phỏng cây 3 cấp: petshop (gốc) → cho / meo (cấp 1) → cho-thuc-an (cấp 2) → hat-cho-cho (cấp 3).
const rows = [
  row('petshop', null),
  row('cho', 'petshop', 0),
  row('meo', 'petshop', 1),
  row('cho-thuc-an', 'cho'),
  row('hat-cho-cho', 'cho-thuc-an'),
];

// Nhóm kiểm thử hàm tạo URL slug từ tên danh mục tiếng Việt.
describe('slugify', () => {
  // Đầu vào: tên tiếng Việt có dấu, chữ Đ, khoảng trắng thừa, ký tự đặc biệt và chuỗi dài quá 80 ký tự.
  // Hành động: gọi `slugify(...)` cho từng trường hợp.
  // Mong đợi: bỏ dấu tiếng Việt, nối bằng dấu gạch ngang, trả về rỗng nếu toàn ký tự đặc biệt và cắt tối đa 80 ký tự.
  it('makes a URL slug from a Vietnamese name', () => {
    expect(slugify('  Pate cho Mèo & Chó  ')).toBe('pate-cho-meo-cho');
    expect(slugify('Đồ chơi')).toBe('do-choi');
    expect(slugify('!!!')).toBe('');
    expect(slugify('a'.repeat(100)).length).toBe(80);
  });
});

// Nhóm kiểm thử dựng cây danh mục và lọc danh sách danh mục cha hợp lệ (giới hạn 3 cấp).
describe('buildAdminTree / parentOptions', () => {
  const { root, nodes } = buildAdminTree(rows, 'petshop');

  // Đầu vào: mảng phẳng `rows` và slug gốc `'petshop'`.
  // Hành động: kiểm tra kết quả `root` và `nodes` trả về từ `buildAdminTree`.
  // Mong đợi: xác định đúng nút gốc, gán đúng độ sâu `depth` cho các nhánh cấp 1 đến cấp 3.
  it('nests the shop rows with their depth', () => {
    expect(root?.slug).toBe('petshop');
    expect(nodes.map((n) => [n.slug, n.depth])).toEqual([
      ['cho', 1],
      ['meo', 1],
    ]);
    expect(nodes[0].children[0].children[0]).toMatchObject({
      slug: 'hat-cho-cho',
      depth: 3,
    });
  });

  // Đầu vào: cây danh mục đã dựng với nút tạo mới (`null`), nút `cho-thuc-an` (cao 1) và nút `cho` (cao 2).
  // Hành động: gọi `parentOptions(nodes, root, current)` cho từng trường hợp.
  // Mong đợi: chỉ gợi ý các danh mục cha giữ tổng độ sâu cây <= 3 và loại trừ chính nó cùng các nhánh con.
  it('offers only parents that keep the tree within 3 levels and away from the node itself', () => {
    if (!root) {
      throw new Error('root expected');
    }

    // Tạo mới: không được chọn nút cấp 3 (`hat-cho-cho`) làm cha vì sẽ tạo ra cấp 4.
    const forNew = parentOptions(nodes, root, null).map((o) => o.id);
    expect(forNew).toEqual(['petshop', 'cho', 'cho-thuc-an', 'meo']);

    // Di chuyển `cho-thuc-an` (có 1 tầng con): chỉ có thể đặt dưới gốc hoặc các nút cấp 1.
    const group = nodes[0].children[0];
    expect(parentOptions(nodes, root, group).map((o) => o.id)).toEqual([
      'petshop',
      'cho',
      'meo',
    ]);

    // Di chuyển `cho` (có 2 tầng con): chỉ có thể nằm trực tiếp dưới gốc `petshop`.
    expect(parentOptions(nodes, root, nodes[0]).map((o) => o.id)).toEqual(['petshop']);
  });

  // Đầu vào: cây danh mục đã dựng, gọi `parentOptions` cho danh mục tạo mới.
  // Hành động: lấy danh sách thuộc tính `label` của các lựa chọn cha.
  // Mong đợi: nhãn hiển thị đầy đủ đường dẫn phân cấp (`cho › cho-thuc-an`) để phân biệt các nhóm trùng tên (như Thức ăn của Chó / Mèo).
  it('labels each option with its full path, so same-named groups (Thức ăn of Chó / Mèo) differ', () => {
    if (!root) {
      throw new Error('root expected');
    }

    expect(parentOptions(nodes, root, null).map((o) => o.label)).toEqual([
      'petshop (gốc)',
      'cho',
      'cho › cho-thuc-an',
      'meo',
    ]);
  });
});

// Nhóm kiểm thử đổi vị trí lên/xuống giữa các danh mục cùng cấp.
describe('moveInSiblings', () => {
  // Đầu vào: danh sách id anh em và hướng di chuyển `-1` (lên) hoặc `1` (xuống).
  // Hành động: gọi `moveInSiblings` với phần tử ở giữa và phần tử ở hai đầu danh sách.
  // Mong đợi: hoán đổi đúng với phần tử liền kề, và trả về `null` khi đã chạm mép đầu/cuối.
  it('swaps with the neighbour and stops at the edges', () => {
    expect(moveInSiblings(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveInSiblings(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveInSiblings(['a', 'b'], 'a', -1)).toBeNull();
    expect(moveInSiblings(['a', 'b'], 'b', 1)).toBeNull();
  });
});

// Nhóm kiểm thử tạo thông báo giải thích lý do chặn xoá danh mục.
describe('deleteBlockReason', () => {
  // Đầu vào: bộ đếm rỗng (`zero`) và bộ đếm còn 2 danh mục con, 3 sản phẩm.
  // Hành động: gọi `deleteBlockReason(...)`.
  // Mong đợi: trả về `null` nếu không còn gì ràng buộc, ngược lại trả về câu giải thích đầy đủ.
  it('explains what still uses the category', () => {
    expect(deleteBlockReason(zero)).toBeNull();
    expect(deleteBlockReason({ ...zero, products: 3, children: 2 })).toBe(
      'Còn 2 danh mục con, 3 sản phẩm.',
    );
  });
});

// Nhóm kiểm thử hàm kiểm tra hợp lệ cho form tạo/sửa danh mục.
describe('validateCategoryForm', () => {
  // Dữ liệu form mẫu hoàn toàn hợp lệ dùng làm gốc cho các test case bên dưới.
  const ok = {
    name: 'Pate',
    slug: 'pate-cho-meo',
    description: '',
    parentId: 'p',
  };

  // Đầu vào: dữ liệu form hợp lệ `ok`.
  // Hành động: gọi `validateCategoryForm(ok)`.
  // Mong đợi: trả về object rỗng `{}` (không có lỗi trường nào).
  it('accepts what the server accepts', () => {
    expect(validateCategoryForm(ok)).toEqual({});
  });

  // Đầu vào: lần lượt làm sai từng trường (tên rỗng, tên > 100 ký tự, slug sai định dạng, mô tả > 500 ký tự, thiếu parentId).
  // Hành động: gọi `validateCategoryForm(...)` với từng biến thể lỗi.
  // Mong đợi: trả về thông báo lỗi (truthy) đúng tại trường vi phạm.
  it('flags each field the server would refuse', () => {
    expect(validateCategoryForm({ ...ok, name: '  ' }).name).toBeTruthy();
    expect(validateCategoryForm({ ...ok, name: 'x'.repeat(101) }).name).toBeTruthy();
    expect(validateCategoryForm({ ...ok, slug: 'Pate Mèo' }).slug).toBeTruthy();
    expect(
      validateCategoryForm({ ...ok, description: 'x'.repeat(501) }).description,
    ).toBeTruthy();
    expect(validateCategoryForm({ ...ok, parentId: '' }).parentId).toBeTruthy();
  });
});

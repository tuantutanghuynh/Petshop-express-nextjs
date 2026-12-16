// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_TREE,
  flattenTree,
  planCategoryTree,
} from '../scripts/categoryTree';

/**
 * Kiểm thử dữ liệu cây danh mục Petshop (spec 2026-10-20) và bộ lập kế hoạch
 * chạy thử (dry-run planner) đứng sau lệnh `npm run seed:category-tree`:
 * - Kiểm tra cấu trúc danh mục gốc Chó/Mèo, số nhóm con và danh mục lá.
 * - Kiểm tra tính duy nhất, định dạng slug an toàn cho URL và thứ tự cha trước con.
 * - Kiểm tra hàm `planCategoryTree` quyết định chính xác hành động create/update/keep
 *   (và không bao giờ xoá danh mục đã tồn tại).
 */

// Nhóm test kiểm tra tính toàn vẹn của dữ liệu cây danh mục sau khi làm phẳng
describe('category tree data', () => {
  // Làm phẳng cây danh mục dưới nút gốc 'petshop' để kiểm tra toàn bộ danh sách phẳng
  const flat = flattenTree('petshop', CATEGORY_TREE);

  // Làm phẳng CATEGORY_TREE → kiểm tra đúng 2 nhánh gốc Chó/Mèo, 4 nhóm con của Chó, 5 của Mèo và tổng 46 mục
  it('has Chó and Mèo with the groups and leaves of the spec', () => {
    expect(flat.slice(0, 2).map((c) => c.slug)).toEqual(['cho', 'cho-thuc-an']);
    expect(
      flat.filter((c) => c.parentSlug === 'petshop').map((c) => c.name),
    ).toEqual(['Chó', 'Mèo']);
    expect(flat.filter((c) => c.parentSlug === 'cho').length).toBe(4);
    expect(flat.filter((c) => c.parentSlug === 'meo').length).toBe(5);
    expect(flat.length).toBe(2 + 9 + 35);
  });

  // Duyệt toàn bộ danh mục đã làm phẳng → slug không trùng lặp, khớp regex URL-safe, và cha luôn xuất hiện trước con
  it('uses unique, URL-safe slugs and lists parents before children', () => {
    // Kiểm tra mọi slug là duy nhất và chỉ gồm chữ thường, số, dấu gạch ngang (1..80 ký tự)
    const slugs = flat.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs)
      expect(s).toMatch(/^[a-z0-9-]{1,80}$/);

    // Kiểm tra thứ tự topo: khi seed tuần tự, danh mục cha phải đã tồn tại trước khi tạo con
    const seen = new Set(['petshop']);
    for (const c of flat) {
      expect(seen.has(c.parentSlug), c.slug).toBe(true);
      seen.add(c.slug);
    }
  });

  // Lọc các danh mục con của 'cho-thuc-an' → sortOrder phải được đánh số liên tiếp từ 0 theo đúng thứ tự khai báo
  it('numbers siblings in listed order', () => {
    expect(
      flat
        .filter((c) => c.parentSlug === 'cho-thuc-an')
        .map((c) => c.sortOrder),
    ).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

// Nhóm test hàm lập kế hoạch đồng bộ cây danh mục (create / update / keep)
describe('planCategoryTree', () => {
  // Cấu trúc cây danh mục mong muốn (trạng thái đích) dùng chung cho các kịch bản
  const wanted = [
    { slug: 'cho', name: 'Chó', parentSlug: 'petshop', sortOrder: 0 },
    { slug: 'meo', name: 'Mèo', parentSlug: 'petshop', sortOrder: 1 },
    { slug: 'cho-thuc-an', name: 'Thức ăn', parentSlug: 'cho', sortOrder: 0 },
  ];

  // DB hiện có 'cho' (khác tên), 'meo' (giống hệt), thiếu 'cho-thuc-an' → planner trả về update, keep, create tương ứng
  it('creates what is missing, updates what differs, keeps the rest', () => {
    const plan = planCategoryTree(
      [
        { slug: 'cho', name: 'Cho chó', parentSlug: 'petshop', sortOrder: 0 },
        { slug: 'meo', name: 'Mèo', parentSlug: 'petshop', sortOrder: 1 },
      ],
      wanted,
    );
    expect(plan.map((s) => `${s.action}:${s.category.slug}`)).toEqual([
      'update:cho',
      'keep:meo',
      'create:cho-thuc-an',
    ]);
  });

  // DB hiện có 'cho-thuc-an' đang gắn sai cha ('petshop' thay vì 'cho') → planner đánh dấu action là 'update' để di chuyển
  it('moves a category whose parent differs', () => {
    const plan = planCategoryTree(
      [
        {
          slug: 'cho-thuc-an',
          name: 'Thức ăn',
          parentSlug: 'petshop',
          sortOrder: 0,
        },
      ],
      wanted,
    );
    expect(plan.find((s) => s.category.slug === 'cho-thuc-an')?.action).toBe(
      'update',
    );
  });
});

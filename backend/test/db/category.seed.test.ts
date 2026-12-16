// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { applyCategoryTree, readCategoryTreePlan } from '../../scripts/categoryTree';

/**
 * Bộ test kiểm tra script seed cây danh mục (`npm run seed:category-tree -- --apply`).
 *
 * Vì script này có thể được chạy trực tiếp nhiều lần trên môi trường production, nó phải:
 *   1. Có tính bất biến (idempotent): chạy lần thứ 2 trở đi không tạo dư hay thay đổi gì.
 *   2. Cập nhật tại chỗ (in-place): giữ nguyên `id` của các bản ghi đã tồn tại (để sản phẩm và
 *      liên kết không bị đứt), đồng thời sửa lại đúng tên và danh mục cha theo cây chuẩn.
 */

// Nhóm test kiểm tra hàm `applyCategoryTree` và kế hoạch đồng bộ `readCategoryTreePlan`
describe('applyCategoryTree', () => {
  // Đầu vào: bảng `Category` đang trống hoàn toàn
  // Hành động: chạy `applyCategoryTree` lần đầu, sau đó kiểm tra kế hoạch cho lần chạy thứ 2 bằng `readCategoryTreePlan`
  // Kết quả mong đợi: lần đầu tạo mới toàn bộ 47 danh mục (1 root + 46 danh mục con); lần sau mọi mục đều ở trạng thái `keep` (không làm gì thêm)
  it('creates the whole tree once and is a no-op the second time', async () => {
    // Lần 1: tạo toàn bộ cây từ trạng thái rỗng
    const first = await applyCategoryTree(prisma);
    expect(first.every((s) => s.action === 'create')).toBe(true);
    expect(await prisma.category.count()).toBe(1 + 46);

    // Lần 2: đọc kế hoạch đồng bộ -> tất cả đều được giữ nguyên (`keep`)
    const second = await readCategoryTreePlan(prisma);
    expect(second.every((s) => s.action === 'keep')).toBe(true);
  });

  // Đầu vào: DB đã có sẵn các bản ghi cũ với tên sai (`cho`: 'Cho chó') và đặt nhầm cha (`hat-cho-cho` nằm trực tiếp dưới `petshop`)
  // Hành động: chạy `applyCategoryTree(prisma)`
  // Kết quả mong đợi: giữ nguyên `id` của các bản ghi cũ, đổi tên `cho` thành 'Chó', và chuyển `hat-cho-cho` về đúng cha là `cho-thuc-an`
  it('renames and re-parents existing rows in place', async () => {
    // Chuẩn bị dữ liệu cũ có tên và vị trí cha chưa khớp cây chuẩn
    const root = await prisma.category.create({
      data: { slug: 'petshop', name: 'Siêu thị của chó mèo' },
    });
    const old = await prisma.category.create({
      data: { slug: 'cho', name: 'Cho chó', parentId: root.id },
    });
    const misplaced = await prisma.category.create({
      data: { slug: 'hat-cho-cho', name: 'Hạt', parentId: root.id },
    });

    // Áp dụng đồng bộ cây danh mục chuẩn
    await applyCategoryTree(prisma);

    // Kiểm tra `cho` vẫn giữ nguyên `id` cũ nhưng đã được sửa tên thành 'Chó'
    const cho = await prisma.category.findUniqueOrThrow({ where: { slug: 'cho' } });
    expect(cho.id).toBe(old.id);
    expect(cho.name).toBe('Chó');

    // Kiểm tra `hat-cho-cho` vẫn giữ nguyên `id` cũ và đã được gắn lại dưới nhóm `cho-thuc-an`
    const hat = await prisma.category.findUniqueOrThrow({ where: { slug: 'hat-cho-cho' } });
    const group = await prisma.category.findUniqueOrThrow({ where: { slug: 'cho-thuc-an' } });
    expect(hat.id).toBe(misplaced.id);
    expect(hat.parentId).toBe(group.id);
  });
});

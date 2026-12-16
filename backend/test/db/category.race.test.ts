// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { categoryDepth } from '../../utils/categoryTree';
import { withTrigger } from './helpers/db';
import { createAdmin } from './helpers/factories';
import { call } from './helpers/http';

/**
 * Bộ test kiểm tra các điều kiện tranh chấp (race condition) khi có 2 yêu cầu chỉnh sửa
 * cây danh mục xảy ra tại cùng một thời điểm (audit 2026-12-13: T-5).
 *
 * Mục tiêu đảm bảo cơ chế khóa đồng thời ngăn được:
 *   - Tạo vòng lặp cha-con khi 2 nhánh di chuyển chéo vào nhau.
 *   - Tạo nút mồ côi khi vừa xóa danh mục cha vừa thêm danh mục con vào đó.
 *   - Trùng giá trị `sortOrder` khi tạo đồng thời 2 danh mục dưới cùng một cha.
 */

// Tạo cây danh mục tối giản: `petshop` (root) có 2 con ngang cấp là `a` và `b`
async function tree() {
  const root = await prisma.category.create({ data: { slug: 'petshop', name: 'Shop' } });
  const a = await prisma.category.create({
    data: { slug: 'a', name: 'A', parentId: root.id, sortOrder: 0 },
  });
  const b = await prisma.category.create({
    data: { slug: 'b', name: 'B', parentId: root.id, sortOrder: 1 },
  });
  const { token } = await createAdmin();
  const as = (m: 'post' | 'patch' | 'delete' | 'put', url: string) =>
    call(m, `/api/v1/categories${url}`, { token });
  const links = () => prisma.category.findMany({ select: { id: true, parentId: true } });
  return { root, a, b, as, links };
}

// Gắn trigger tạm `pg_sleep(0.2)` lên bảng `Category` mỗi khi INSERT/UPDATE để giữ giao dịch mở
// đủ lâu, buộc cả 2 request chạy song song đều đọc cây trước khi bên nào kịp commit (tái hiện race).
const slowly = <T,>(fn: () => Promise<T>) =>
  withTrigger('Category', 'INSERT OR UPDATE', 'PERFORM pg_sleep(0.2)', fn);

// Nhóm test các thao tác đồng thời làm thay đổi cấu trúc cây danh mục
describe('concurrent changes to the tree', () => {
  // Đầu vào: hai danh mục ngang cấp `a` và `b` dưới `root`
  // Hành động: gửi song song 2 request PATCH — chuyển `a` xuống dưới `b` và chuyển `b` xuống dưới `a`
  // Kết quả mong đợi: đúng 1 request thành công (200), request còn lại bị chặn (409 `CATEGORY_CYCLE`), và mọi nút vẫn nối được về `root` (không tạo vòng lặp)
  it('moving A under B and B under A never makes a loop', async () => {
    const t = await tree();

    // Dùng `Promise.all` kết hợp `slowly` để ép 2 thao tác di chuyển chạy chồng lấp nhau
    const results = await slowly(() =>
      Promise.all([
        t.as('patch', `/${t.a.id}`).send({ parentId: t.b.id }),
        t.as('patch', `/${t.b.id}`).send({ parentId: t.a.id }),
      ]),
    );

    // Chỉ một bên được phép commit, bên kia phải nhận lỗi vòng lặp
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body.error.code).toBe('CATEGORY_CYCLE');

    // Kiểm tra bất biến cây: mọi danh mục đều có độ sâu hợp lệ (>= 0) tính từ `root`
    const all = await t.links();
    for (const c of all)
      expect(categoryDepth(all, c.id, t.root.id)).toBeGreaterThanOrEqual(0);
  });

  // Đầu vào: danh mục `a` hiện đang rỗng dưới `root`
  // Hành động: gửi song song 1 request tạo con dưới `a` và 1 request xóa chính `a`
  // Kết quả mong đợi: chỉ có 2 kết cục hợp lệ — tạo con xong trước thì xóa bị chặn [201, 409], hoặc xóa xong trước thì tạo con báo không thấy cha [404, 200]; không bao giờ để lại danh mục mồ côi
  it('a category deleted while a child is added under it never leaves the child without a parent', async () => {
    const t = await tree();

    const [created, removed] = await slowly(() =>
      Promise.all([
        t.as('post', '').send({ name: 'Con', slug: 'con', parentId: t.a.id }),
        t.as('delete', `/${t.a.id}`),
      ]),
    );

    // Nếu tạo con thắng thì xóa phải trả 409 (không rỗng); ngược lại xóa thắng thì tạo con trả 404
    expect([created.status, removed.status]).toEqual(
      created.status === 201 ? [201, 409] : [404, 200],
    );

    // Xác minh toàn bộ nút trong bảng vẫn nối được về `root`, không có nút nào mất cha
    const all = await t.links();
    for (const c of all)
      expect(categoryDepth(all, c.id, t.root.id)).toBeGreaterThanOrEqual(0);
  });

  // Đầu vào: danh mục cha `a` chưa có danh mục con nào
  // Hành động: gửi song song 2 request POST tạo hai danh mục mới `x` và `y` dưới cùng cha `a`
  // Kết quả mong đợi: hai danh mục nhận hai vị trí `sortOrder` phân biệt là [0, 1], không bị trùng 0
  it('two new categories under one parent get different positions', async () => {
    const t = await tree();

    await slowly(() =>
      Promise.all(
        ['x', 'y'].map((slug) =>
          t.as('post', '').send({ name: slug, slug, parentId: t.a.id }),
        ),
      ),
    );

    const rows = await prisma.category.findMany({
      where: { parentId: t.a.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(rows.map((r) => r.sortOrder)).toEqual([0, 1]);
  });
});

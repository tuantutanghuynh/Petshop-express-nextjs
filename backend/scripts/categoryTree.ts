// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Dữ liệu cây danh mục petshop (spec 2026-10-20: loài -> nhóm -> danh mục lá) và bộ lập kế hoạch
// đồng bộ vào DB. Slug là duy nhất toàn cục nên các mục trùng tên giữa Chó và Mèo có hậu tố phân
// biệt. Chỉ tạo/cập nhật theo slug và không bao giờ xóa nên an toàn khi chạy trên production.

import type { PrismaClient } from '@prisma/client';

export type TreeNode = {
  slug: string;
  name: string;
  children?: TreeNode[];
};

export type PlannedCategory = {
  slug: string;
  name: string;
  parentSlug: string;
  sortOrder: number;
};

export type ExistingCategory = {
  slug: string;
  name: string;
  parentSlug: string | null;
  sortOrder: number;
};

export type PlanStep = {
  action: 'create' | 'update' | 'keep';
  category: PlannedCategory;
};

export const ROOT_SLUG = 'petshop';
const ROOT_NAME = 'Siêu thị của chó mèo';

// Chuyển nhanh danh sách cặp [slug, name] thành các nút lá của cây danh mục.
const leaves = (pairs: [string, string][]): TreeNode[] =>
  pairs.map(([slug, name]) => ({ slug, name }));

// Định nghĩa toàn bộ cây danh mục chuẩn của cửa hàng thú cưng.
export const CATEGORY_TREE: TreeNode[] = [
  {
    slug: 'cho',
    name: 'Chó',
    children: [
      {
        slug: 'cho-thuc-an',
        name: 'Thức ăn',
        children: leaves([
          ['hat-cho-cho', 'Hạt cho chó'],
          ['pate-cho-cho', 'Pate cho chó'],
          ['banh-thuong-cho-cho', 'Bánh thưởng'],
          ['thuc-an-cao-cap-cho-cho', 'Thức ăn cao cấp'],
          ['thuc-an-cho-cho-con', 'Thức ăn cho chó con'],
          ['thuc-an-thu-y-cho-cho', 'Thức ăn thú y'],
          ['sua-cho-cho-meo', 'Sữa cho chó mèo'],
        ]),
      },
      {
        slug: 'cho-do-choi',
        name: 'Đồ chơi',
        children: leaves([
          ['thu-nhoi-bong', 'Thú nhồi bông'],
          ['xuong-gam', 'Xương gặm'],
          ['banh-quy-gam', 'Bánh quy gặm'],
        ]),
      },
      {
        slug: 'cho-phu-kien-nha',
        name: 'Phụ kiện & nhà',
        children: leaves([
          ['vong-co-day-dat', 'Vòng cổ & dây dắt'],
          ['nem-chuong', 'Nệm & chuồng'],
          ['dung-cu-an-uong-cho-cho', 'Dụng cụ ăn uống'],
          ['ta-khay-ve-sinh', 'Tã & khay vệ sinh'],
        ]),
      },
      {
        slug: 'cho-ve-sinh-suc-khoe',
        name: 'Vệ sinh & sức khỏe',
        children: leaves([
          ['sua-tam-cho-cho', 'Sữa tắm cho chó'],
          ['tri-ve-ran-xo-giun', 'Trị ve rận & xổ giun'],
          ['ve-sinh-rang-mieng', 'Vệ sinh răng miệng'],
          ['ve-sinh-tai-mat-cho-cho', 'Vệ sinh tai mắt'],
          ['vitamin-bo-sung-cho-cho', 'Vitamin & bổ sung'],
        ]),
      },
    ],
  },
  {
    slug: 'meo',
    name: 'Mèo',
    children: [
      {
        slug: 'meo-thuc-an',
        name: 'Thức ăn',
        children: leaves([
          ['hat-cho-meo', 'Hạt cho mèo'],
          ['pate-cho-meo', 'Pate cho mèo'],
          ['banh-thuong-cho-meo', 'Bánh thưởng cho mèo'],
          ['sup-thuong-cho-meo', 'Súp thưởng cho mèo'],
          ['thuc-an-cho-meo-con', 'Thức ăn cho mèo con'],
          ['thuc-an-thu-y-cho-meo', 'Thức ăn thú y'],
        ]),
      },
      {
        slug: 'meo-do-choi-phu-kien',
        name: 'Đồ chơi & phụ kiện',
        children: leaves([
          ['do-choi-cho-meo', 'Đồ chơi cho mèo'],
          ['ban-cao-mong', 'Bàn cào móng'],
          ['balo-tui-van-chuyen', 'Balo & túi vận chuyển'],
          ['dung-cu-an-uong-cho-meo', 'Dụng cụ ăn uống'],
        ]),
      },
      {
        slug: 'meo-ve-sinh',
        name: 'Vệ sinh',
        children: leaves([
          ['sua-tam-cho-meo', 'Sữa tắm cho mèo'],
          ['ve-sinh-tai-mat-cho-meo', 'Vệ sinh tai mắt'],
          ['cham-soc-ve-sinh', 'Chăm sóc vệ sinh'],
        ]),
      },
      {
        slug: 'meo-cat-khay',
        name: 'Cát & khay vệ sinh',
        children: leaves([['cat-ve-sinh', 'Cát vệ sinh']]),
      },
      {
        slug: 'meo-suc-khoe',
        name: 'Sức khỏe',
        children: leaves([
          ['vitamin-bo-sung-cho-meo', 'Vitamin & bổ sung'],
          ['cham-soc-suc-khoe', 'Chăm sóc sức khỏe'],
        ]),
      },
    ],
  },
];

// Trải phẳng cây danh mục theo thứ tự tiền thứ tự (pre-order): cha luôn đứng trước con
// để khi ghi vào DB luôn tìm thấy bản ghi cha đã tồn tại.
export function flattenTree(rootSlug: string, nodes: TreeNode[]): PlannedCategory[] {
  return nodes.flatMap((node, i) => [
    { slug: node.slug, name: node.name, parentSlug: rootSlug, sortOrder: i },
    ...flattenTree(node.slug, node.children ?? []),
  ]);
}

// So sánh danh mục hiện có trong DB với danh mục mong muốn để lập kế hoạch create / update / keep.
export function planCategoryTree(
  existing: ExistingCategory[],
  wanted: PlannedCategory[],
): PlanStep[] {
  const bySlug = new Map(existing.map((c) => [c.slug, c]));

  return wanted.map((category) => {
    const current = bySlug.get(category.slug);
    if (!current) {
      return { action: 'create', category };
    }

    const same =
      current.name === category.name &&
      current.parentSlug === category.parentSlug &&
      current.sortOrder === category.sortOrder;

    return { action: same ? 'keep' : 'update', category };
  });
}

// Đọc toàn bộ danh mục hiện tại trong DB và ánh xạ parentId sang parentSlug để dễ đối chiếu.
async function readExisting(db: PrismaClient): Promise<ExistingCategory[]> {
  const rows = await db.category.findMany({
    select: { id: true, slug: true, name: true, parentId: true, sortOrder: true },
  });
  const slugById = new Map(rows.map((r) => [r.id, r.slug]));

  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    sortOrder: r.sortOrder,
    parentSlug: r.parentId ? slugById.get(r.parentId) ?? null : null,
  }));
}

// Đọc trạng thái hiện tại trong DB và tạo danh sách các bước đồng bộ cây danh mục (chỉ xem trước).
export async function readCategoryTreePlan(db: PrismaClient): Promise<PlanStep[]> {
  return planCategoryTree(await readExisting(db), flattenTree(ROOT_SLUG, CATEGORY_TREE));
}

// Áp dụng kế hoạch đồng bộ cây danh mục trong một transaction duy nhất (cha trước, con sau).
// Tự tạo nút gốc khi DB mới tinh; nếu nút gốc đã tồn tại thì giữ nguyên không sửa.
export async function applyCategoryTree(db: PrismaClient): Promise<PlanStep[]> {
  const plan = await readCategoryTreePlan(db);

  await db.$transaction(async (tx) => {
    // Đảm bảo danh mục gốc của cửa hàng tồn tại trước khi ghi các nhánh con.
    const root = await tx.category.upsert({
      where: { slug: ROOT_SLUG },
      create: { slug: ROOT_SLUG, name: ROOT_NAME },
      update: {},
    });

    const idBySlug = new Map([[ROOT_SLUG, root.id]]);

    for (const { action, category: c } of plan) {
      const parentId = idBySlug.get(c.parentSlug);
      if (!parentId) {
        throw new Error(`Category tree error: parent ${c.parentSlug} of ${c.slug} is missing`);
      }

      const data = { name: c.name, parentId, sortOrder: c.sortOrder };
      const row =
        action === 'keep'
          ? await tx.category.findUniqueOrThrow({ where: { slug: c.slug }, select: { id: true } })
          : await tx.category.upsert({
              where: { slug: c.slug },
              create: { slug: c.slug, ...data },
              update: data,
              select: { id: true },
            });

      idBySlug.set(c.slug, row.id);
    }
  });

  return plan;
}

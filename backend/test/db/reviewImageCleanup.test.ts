// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
// Kiểm thử tác vụ dọn dẹp ảnh đánh giá dư thừa chạy hằng ngày (ADR-028) trên DB thật
// kết hợp với Cloudinary giả lập:
// - Ảnh đang được bất kỳ đánh giá nào sử dụng (APPROVED, HIDDEN hay PENDING) phải được giữ lại.
// - Chỉ xoá ảnh cũ không còn được tham chiếu dưới thư mục `reviews/`.
// - Ảnh mới tải lên chưa đủ thời gian ân hạn không bị xoá nhầm.
// - Không xoá bất kỳ ảnh nào nếu quá trình liệt kê (list) bị lỗi giữa chừng hoặc thiếu cloud name.
// - Chia nhỏ đợt xoá tối đa 100 ảnh mỗi lần gọi API destroy.

import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import {
  cleanupReviewImages,
  type CleanupDeps,
} from '../../services/reviewImageCleanup.service';
import { createUser } from './helpers/factories';
import { IMG, orderWith, productForReview } from './helpers/reviews';

// Mốc thời gian giả định "hiện tại" và mốc "cũ" (trước đó hơn 2 ngày) để kiểm tra ngưỡng tuổi ảnh.
const NOW = new Date('2026-11-12T12:00:00.000Z');
const OLD = '2026-11-10T00:00:00Z';
const PREFIX = 'miniecom-petshop/reviews/';

// Helper tạo nhanh 1 đánh giá trong DB gắn sẵn danh sách ảnh và trạng thái mong muốn.
async function reviewWith(images: string[], status: 'PENDING' | 'HIDDEN' | 'APPROVED') {
  const product = await productForReview();
  const user = await createUser();
  await orderWith(user.id, product.variants[0].id);
  await prisma.productReview.create({
    data: {
      productId: product.id,
      userId: user.id,
      rating: 5,
      content: 'Hàng tốt, đóng gói kỹ.',
      images,
      status,
    },
  });
}

// Tạo bản giả lập (fake) cho Cloudinary API gồm `list` (phân trang theo cursor) và `destroy`,
// đồng thời ghi lại các cursor đã gọi và các lô ảnh đã bị xoá để test kiểm chứng.
function fakeCloudinary(pages: { public_id: string; created_at: string }[][]) {
  const deleted: string[][] = [];
  const cursors: (string | undefined)[] = [];

  const deps: CleanupDeps = {
    list: async (cursor) => {
      cursors.push(cursor);
      const i = cursor ? Number(cursor) : 0;
      return {
        resources: pages[i] ?? [],
        next_cursor: i + 1 < pages.length ? String(i + 1) : undefined,
      };
    },
    destroy: async (ids) => {
      deleted.push(ids);
    },
  };

  return { deps, deleted, cursors };
}

// Nhóm kịch bản kiểm thử hàm dọn dẹp ảnh đánh giá `cleanupReviewImages`.
describe('cleanupReviewImages', () => {
  // Bối cảnh: DB có 3 ảnh đang được dùng bởi 3 đánh giá ở các trạng thái APPROVED, HIDDEN, PENDING;
  // Cloudinary trả về 2 trang gồm 6 ảnh: 3 ảnh đang dùng, 2 ảnh mồ côi cũ, và 1 ảnh mới tải lên 30 phút trước.
  // Hành động: Chạy `cleanupReviewImages` với mốc `NOW`.
  // Kỳ vọng: Duyệt đủ cả 2 trang cursor (`undefined`, `'1'`), chỉ xoá đúng 2 ảnh mồ côi cũ
  // và trả về thống kê `{ scanned: 6, deleted: 2 }`.
  it('deletes only old photos no review uses, across listing pages', async () => {
    // Chuẩn bị dữ liệu đánh giá trong DB cho cả 3 trạng thái
    await reviewWith([IMG(1)], 'APPROVED');
    await reviewWith([IMG(2)], 'HIDDEN');
    await reviewWith([IMG(3)], 'PENDING');

    // Giả lập 2 trang danh sách ảnh trên Cloudinary
    const cloud = fakeCloudinary([
      [
        { public_id: `${PREFIX}p1`, created_at: OLD },
        { public_id: `${PREFIX}orphan-a`, created_at: OLD },
      ],
      [
        { public_id: `${PREFIX}p2`, created_at: OLD },
        { public_id: `${PREFIX}p3`, created_at: OLD },
        { public_id: `${PREFIX}orphan-b`, created_at: OLD },
        { public_id: `${PREFIX}just-uploaded`, created_at: '2026-11-12T11:30:00Z' },
      ],
    ]);

    // Chạy tác vụ dọn dẹp và đối chiếu kết quả
    const result = await cleanupReviewImages(NOW, cloud.deps, PREFIX);

    expect(cloud.cursors).toEqual([undefined, '1']);
    expect(cloud.deleted.flat().sort()).toEqual([`${PREFIX}orphan-a`, `${PREFIX}orphan-b`]);
    expect(result).toEqual({ scanned: 6, deleted: 2 });
  });

  // Bối cảnh: Lần gọi `list` trang 1 thành công và trả về `next_cursor`, nhưng trang 2 bị lỗi `rate limited`.
  // Hành động: Chạy `cleanupReviewImages`.
  // Kỳ vọng: Ném ra lỗi `rate limited` và tuyệt đối không gọi `destroy` xoá bất kỳ ảnh nào.
  it('deletes nothing when the listing fails part-way', async () => {
    const cloud = fakeCloudinary([[{ public_id: `${PREFIX}orphan`, created_at: OLD }]]);
    let calls = 0;

    // Ghi đè hàm `list` để thành công ở lần gọi đầu và ném lỗi ở lần gọi thứ hai
    const deps: CleanupDeps = {
      list: async (cursor) => {
        calls += 1;
        if (calls > 1) {
          throw new Error('rate limited');
        }
        return {
          resources: [{ public_id: `${PREFIX}orphan`, created_at: OLD }],
          next_cursor: 'more',
        };
        void cursor;
      },
      destroy: cloud.deps.destroy,
    };

    await expect(cleanupReviewImages(NOW, deps, PREFIX)).rejects.toThrow('rate limited');
    // Quan trọng: nếu không gom đủ toàn bộ danh sách ảnh mà đã xoá dở thì rất nguy hiểm
    expect(cloud.deleted).toEqual([]);
  });

  // Bối cảnh: Thiếu cấu hình `CLOUDINARY_CLOUD_NAME` (truyền `null`).
  // Hành động: Gọi `cleanupReviewImages`.
  // Kỳ vọng: Từ chối chạy và báo lỗi chứa `CLOUDINARY_CLOUD_NAME` để tránh nhận diện sai rằng mọi ảnh đều thừa,
  // đồng thời không gọi `list` hay `destroy`.
  it('refuses to run without the cloud name (every file would look unused)', async () => {
    const cloud = fakeCloudinary([[{ public_id: `${PREFIX}p1`, created_at: OLD }]]);

    await expect(cleanupReviewImages(NOW, cloud.deps, PREFIX, null)).rejects.toThrow(
      'CLOUDINARY_CLOUD_NAME',
    );
    expect(cloud.cursors).toEqual([]);
    expect(cloud.deleted).toEqual([]);
  });

  // Bối cảnh: Có 250 ảnh mồ côi cũ cần xoá trên Cloudinary.
  // Hành động: Chạy `cleanupReviewImages`.
  // Kỳ vọng: Hàm `destroy` được gọi 3 lần với kích thước từng lô là `[100, 100, 50]`
  // (không vượt quá giới hạn 100 ảnh/lần gọi của Cloudinary).
  it('deletes in batches of at most 100', async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      public_id: `${PREFIX}o${i}`,
      created_at: OLD,
    }));
    const cloud = fakeCloudinary([many]);

    await cleanupReviewImages(NOW, cloud.deps, PREFIX);

    expect(cloud.deleted.map((b) => b.length)).toEqual([100, 100, 50]);
  });
});

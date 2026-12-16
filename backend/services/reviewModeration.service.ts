// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Service kiểm duyệt đánh giá sản phẩm dành cho admin (spec 2026-11-10, ADR-027).
// Nguyên tắc: chỉ ẩn đánh giá vi phạm nội dung (spam, lạm dụng, số điện thoại...), không bao giờ ẩn
// chỉ vì đánh giá tiêu cực để giữ tính trung thực của điểm sao.
//
// Lưu ý đồng bộ & concurrency: Product.reviewCount và ratingSum chỉ tính đánh giá APPROVED.
// Mọi thao tác chuyển trạng thái đều dùng optimistic locking theo status, rating và updatedAt
// trong cùng một transaction để hai admin bấm cùng lúc hoặc khách hàng vừa sửa bài không thể
// làm lệch bộ đếm — bên đến sau không khớp bản ghi nào và nhận 409 REVIEW_CHANGED.

import type { Prisma, ReviewStatus } from '@prisma/client';
import ApiError from '../utils/ApiError';
import prisma from './prisma';
import { reviewChanged } from './review.service';

const notFound = () =>
  new ApiError(404, 'REVIEW_NOT_FOUND', 'Không tìm thấy đánh giá');

// Các trường trả về cho bảng quản trị đánh giá.
const ADMIN_ROW = {
  id: true,
  rating: true,
  content: true,
  images: true,
  status: true,
  adminReply: true,
  adminReplyAt: true,
  approvedAt: true,
  createdAt: true,
  updatedAt: true,
  product: { select: { id: true, name: true, slug: true } },
  user: { select: { id: true, fullName: true, email: true } },
} as const;

// Chuyển trạng thái đánh giá một cách an toàn và đồng bộ bộ đếm sao của sản phẩm.
// `seen` là mốc updatedAt mà admin đang xem: nếu khách sửa nội dung sau khi trang tải xong,
// điều kiện cập nhật sẽ không khớp và trả 409 thay vì duyệt nhầm nội dung chưa đọc.
async function move(
  id: string,
  allowedFrom: ReviewStatus[],
  to: ReviewStatus,
  now: Date,
  seen?: Date,
) {
  const current = await prisma.productReview.findUnique({
    where: { id },
    select: {
      status: true,
      rating: true,
      productId: true,
      updatedAt: true,
    },
  });

  if (!current) {
    throw notFound();
  }

  if (!allowedFrom.includes(current.status)) {
    throw reviewChanged();
  }

  return prisma.$transaction(async (tx) => {
    // Cập nhật có điều kiện (optimistic lock) để chặn race condition giữa admin và khách sửa bài.
    const { count } = await tx.productReview.updateMany({
      where: {
        id,
        status: current.status,
        rating: current.rating,
        updatedAt: seen ?? current.updatedAt,
      },
      data: {
        status: to,
        ...(to === 'APPROVED' && { approvedAt: now }),
      },
    });

    if (count !== 1) {
      throw reviewChanged();
    }

    // Chỉ cộng (+1) khi chuyển sang APPROVED, hoặc trừ (-1) khi rút khỏi APPROVED.
    const sign = to === 'APPROVED' ? 1 : current.status === 'APPROVED' ? -1 : 0;
    if (sign !== 0) {
      await tx.product.update({
        where: { id: current.productId },
        data: {
          reviewCount: { increment: sign },
          ratingSum: { increment: sign * current.rating },
        },
      });
    }

    return tx.productReview.findUniqueOrThrow({
      where: { id },
      select: ADMIN_ROW,
    });
  });
}

// Duyệt đánh giá (từ PENDING hoặc HIDDEN sang APPROVED).
export const approveReview = (id: string, seen?: Date, now = new Date()) =>
  move(id, ['PENDING', 'HIDDEN'], 'APPROVED', now, seen);

// Ẩn đánh giá vi phạm (từ PENDING hoặc APPROVED sang HIDDEN).
export const hideReview = (id: string, seen?: Date, now = new Date()) =>
  move(id, ['PENDING', 'APPROVED'], 'HIDDEN', now, seen);

// Lưu hoặc xoá phản hồi của admin dưới đánh giá (hiển thị công khai khi đánh giá đã APPROVED; truyền null để xoá).
export async function replyToReview(
  id: string,
  reply: string | null,
  now = new Date(),
) {
  const text = reply?.trim() || null;

  const { count } = await prisma.productReview.updateMany({
    where: { id },
    data: {
      adminReply: text,
      adminReplyAt: text ? now : null,
    },
  });

  if (count === 0) {
    throw notFound();
  }

  return prisma.productReview.findUniqueOrThrow({
    where: { id },
    select: ADMIN_ROW,
  });
}

// Lấy danh sách đánh giá cho màn hình kiểm duyệt admin có lọc theo trạng thái/số sao và phân trang.
export async function adminReviews(q: {
  status?: ReviewStatus;
  rating?: number;
  take: number;
  skip: number;
}) {
  const where: Prisma.ProductReviewWhereInput = {
    ...(q.status && { status: q.status }),
    ...(q.rating !== undefined && { rating: q.rating }),
  };

  const [items, total] = await Promise.all([
    // Sắp xếp cũ nhất lên trước để admin xử lý hàng đợi theo đúng thứ tự gửi đến.
    prisma.productReview.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: q.skip,
      take: q.take,
      select: ADMIN_ROW,
    }),
    prisma.productReview.count({ where }),
  ]);

  return { items, total };
}

// Đếm số lượng đánh giá đang chờ duyệt để hiển thị badge thông báo cho admin.
export async function pendingReviewCount(): Promise<number> {
  return prisma.productReview.count({
    where: { status: 'PENDING' },
  });
}

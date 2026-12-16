// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Nghiệp vụ đánh giá sản phẩm từ khách đã mua hàng (spec 2026-11-10, ADR-027): kiểm tra quyền
// viết, tạo/sửa đánh giá và truy vấn danh sách công khai. Phần duyệt/ẩn và cập nhật bộ đếm sao
// nằm trong reviewModeration.service.ts.

import { Prisma } from '@prisma/client';
import { ORDER_STATUS } from '../constants/order';
import { PRODUCT_STATUS } from '../constants/product';
import { REVIEW_AUTHOR_FALLBACK, type ReviewSort } from '../constants/review';
import ApiError from '../utils/ApiError';
import prisma from './prisma';

export type ReviewInput = {
  productId: string;
  rating: number;
  content: string;
  images?: string[];
};

export type ReviewPatch = Partial<Omit<ReviewInput, 'productId'>>;

const OWN_ROW = {
  id: true,
  productId: true,
  rating: true,
  content: true,
  images: true,
  status: true,
  adminReply: true,
  adminReplyAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const reviewChanged = () =>
  new ApiError(
    409,
    'REVIEW_CHANGED',
    'Đánh giá vừa được thay đổi. Tải lại trang rồi thử lại.',
  );

const reviewNotFound = () =>
  new ApiError(404, 'REVIEW_NOT_FOUND', 'Không tìm thấy đánh giá');

const productNotFound = () =>
  new ApiError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm');

// Lấy từ cuối cùng trong họ tên khách hàng ("Nguyễn Văn Tú" -> "Tú") để hiển thị tự nhiên mà
// không làm lộ họ tên đầy đủ, email hay số điện thoại.
export function authorName(fullName: string | null): string {
  return fullName?.trim().split(/\s+/).pop() || REVIEW_AUTHOR_FALLBACK;
}

// Kiểm tra người dùng có đơn hàng đã hoàn tất chứa biến thể bất kỳ của sản phẩm hay không.
// Nếu biến thể bị xoá sau đó thì dòng đơn mất liên kết sản phẩm nên không truy vết được (ADR-027).
export async function hasPurchased(userId: string, productId: string): Promise<boolean> {
  const n = await prisma.orderItem.count({
    where: {
      order: { userId, orderStatus: ORDER_STATUS.COMPLETED },
      variant: { productId },
    },
  });
  return n > 0;
}

// Kiểm tra quyền đánh giá và trả về đánh giá hiện có (nếu có) của người dùng cho sản phẩm.
export async function eligibility(userId: string, productId: string) {
  const [canReview, review] = await Promise.all([
    hasPurchased(userId, productId),
    prisma.productReview.findUnique({
      where: { productId_userId: { productId, userId } },
      select: OWN_ROW,
    }),
  ]);
  return { canReview, review };
}

// Tạo mới đánh giá cho sản phẩm (chỉ cho phép khách đã mua hoàn tất, mỗi khách tối đa 1 đánh giá).
export async function createReview(userId: string, input: ReviewInput) {
  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    select: { id: true },
  });
  if (!product) {
    throw productNotFound();
  }
  if (!(await hasPurchased(userId, input.productId))) {
    throw new ApiError(
      403,
      'NOT_PURCHASED',
      'Chỉ khách đã mua và nhận hàng mới đánh giá được sản phẩm này',
    );
  }

  try {
    return await prisma.productReview.create({
      data: {
        productId: input.productId,
        userId,
        rating: input.rating,
        content: input.content,
        images: input.images ?? [],
      },
      select: OWN_ROW,
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(
        409,
        'REVIEW_EXISTS',
        'Bạn đã đánh giá sản phẩm này. Hãy sửa đánh giá cũ.',
      );
    }
    throw err;
  }
}

// Lấy danh sách đánh giá do chính người dùng hiện tại đã viết.
export async function myReviews(userId: string) {
  return prisma.productReview.findMany({
    where: { userId },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { ...OWN_ROW, product: { select: { name: true, slug: true } } },
  });
}

// Sửa đánh giá: đưa về hàng chờ duyệt (PENDING) và trừ lại số sao khỏi sản phẩm nếu trước đó đã
// được duyệt. Dùng optimistic update khớp đúng status + rating vừa đọc để tránh race condition
// với thao tác kiểm duyệt diễn ra đồng thời (trả về 409 thay vì làm sai lệch bộ đếm sao).
export async function editReview(userId: string, id: string, patch: ReviewPatch) {
  const current = await prisma.productReview.findFirst({
    where: { id, userId },
    select: { status: true, rating: true, productId: true },
  });
  if (!current) {
    throw reviewNotFound();
  }

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.productReview.updateMany({
      where: { id, userId, status: current.status, rating: current.rating },
      data: {
        ...(patch.rating !== undefined && { rating: patch.rating }),
        ...(patch.content !== undefined && { content: patch.content }),
        ...(patch.images !== undefined && { images: patch.images }),
        status: 'PENDING',
        approvedAt: null,
      },
    });
    if (count !== 1) {
      throw reviewChanged();
    }

    if (current.status === 'APPROVED') {
      await tx.product.update({
        where: { id: current.productId },
        data: {
          reviewCount: { decrement: 1 },
          ratingSum: { decrement: current.rating },
        },
      });
    }
    return tx.productReview.findUniqueOrThrow({ where: { id }, select: OWN_ROW });
  });
}

const ORDER: Record<ReviewSort, Prisma.ProductReviewOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  highest: [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
  lowest: [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
};

export type PublicQuery = {
  rating?: number;
  hasImages?: boolean;
  sort: ReviewSort;
  take: number;
  skip: number;
};

// Lấy danh sách đánh giá đã duyệt của sản phẩm đang bán kèm phần thống kê tổng quan phía trên
// (thống kê luôn tính trên toàn bộ đánh giá đã duyệt, không phụ thuộc bộ lọc hiện tại).
export async function publicReviews(slug: string, q: PublicQuery) {
  const product = await prisma.product.findUnique({
    where: { slug },
    select: { id: true, status: true },
  });
  if (!product || product.status !== PRODUCT_STATUS.ACTIVE) {
    throw productNotFound();
  }

  const approved: Prisma.ProductReviewWhereInput = {
    productId: product.id,
    status: 'APPROVED',
  };
  const withImages: Prisma.ProductReviewWhereInput = {
    NOT: { images: { equals: [] } },
  };
  const where: Prisma.ProductReviewWhereInput = {
    ...approved,
    ...(q.rating !== undefined && { rating: q.rating }),
    ...(q.hasImages && withImages),
  };

  const [rows, total, groups, imageCount] = await Promise.all([
    prisma.productReview.findMany({
      where,
      orderBy: ORDER[q.sort],
      skip: q.skip,
      take: q.take,
      select: {
        id: true,
        rating: true,
        content: true,
        images: true,
        adminReply: true,
        adminReplyAt: true,
        createdAt: true,
        updatedAt: true,
        user: { select: { fullName: true } },
      },
    }),
    prisma.productReview.count({ where }),
    prisma.productReview.groupBy({
      by: ['rating'],
      where: approved,
      _count: { _all: true },
    }),
    prisma.productReview.count({ where: { ...approved, ...withImages } }),
  ]);

  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  for (const g of groups) distribution[g.rating as 1 | 2 | 3 | 4 | 5] = g._count._all;

  const count = Object.values(distribution).reduce((a, b) => a + b, 0);
  const sum = Object.entries(distribution).reduce(
    (a, [stars, n]) => a + Number(stars) * n,
    0,
  );
  const items = rows.map(({ user, ...r }) => ({
    ...r,
    authorName: authorName(user.fullName),
  }));

  return {
    items,
    total,
    summary: {
      count,
      average: count ? Math.round((sum / count) * 10) / 10 : 0,
      distribution,
      withImages: imageCount,
    },
  };
}

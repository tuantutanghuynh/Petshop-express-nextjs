// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Controller quản lý đánh giá sản phẩm (theo spec 2026-11-10, ADR-027).
// Mọi trường đầu vào đã được validate ở tầng route; các quy tắc nghiệp vụ nằm trong service.

import type { Request, Response } from 'express';
import type { ReviewStatus } from '@prisma/client';
import {
  REVIEW_ADMIN_PAGE_SIZE,
  REVIEW_MAX_PAGE_SIZE,
  REVIEW_PAGE_SIZE,
  type ReviewSort,
} from '../constants/review';
import * as reviews from '../services/review.service';
import * as moderation from '../services/reviewModeration.service';
import ApiError from '../utils/ApiError';
import sendSuccess from '../utils/ApiResponse';
import asyncHandler from '../utils/asyncHandler';
import { detectImageType } from '../utils/imageType';
import { logger } from '../utils/logger';
import parsePagination from '../utils/pagination';
import { uploadBufferToCloudinary } from './upload.controller';

// Các hàm tiện ích trích xuất nhanh thông tin từ request.
const userId = (req: Request) => req.user?.id ?? '';
const id = (req: Request) => req.params.id as string;
const optionalInt = (v: unknown) => (typeof v === 'string' && v !== '' ? Number(v) : undefined);

// Kiểm tra người dùng hiện tại có đủ điều kiện đánh giá sản phẩm hay không.
export const eligibility = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await reviews.eligibility(userId(req), req.query.productId as string));
});

// Lấy danh sách đánh giá của chính người dùng đang đăng nhập.
export const mine = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await reviews.myReviews(userId(req)));
});

// Tạo đánh giá mới cho sản phẩm.
export const create = asyncHandler(async (req: Request, res: Response) => {
  const { productId, rating, content, images } = req.body as reviews.ReviewInput;
  sendSuccess(
    res,
    await reviews.createReview(userId(req), { productId, rating, content, images }),
    null,
    201
  );
});

// Cập nhật đánh giá đã gửi của người dùng.
export const update = asyncHandler(async (req: Request, res: Response) => {
  const { rating, content, images } = req.body as reviews.ReviewPatch;
  sendSuccess(res, await reviews.editReview(userId(req), id(req), { rating, content, images }));
});

// Tải ảnh đính kèm đánh giá lên Cloudinary và xóa metadata EXIF.
// Multer mới chỉ kiểm tra MIME do trình duyệt khai báo; ở đây kiểm tra lại magic bytes trước khi upload.
export const uploadImage = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw new ApiError(422, 'FILE_REQUIRED', 'Thiếu file ảnh');
  }

  if (!detectImageType(req.file.buffer)) {
    throw new ApiError(422, 'INVALID_FILE_TYPE', 'Chỉ nhận ảnh JPG, PNG hoặc WebP');
  }

  try {
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      subfolder: 'reviews',
      stripMetadata: true,
    });
    sendSuccess(res, { url: result.secure_url }, null, 201);
  } catch (err) {
    logger.error(
      { errorName: err instanceof Error ? err.name : 'unknown' },
      '[reviews] image upload failed'
    );
    throw new ApiError(500, 'UPLOAD_FAILED', 'Chưa tải được ảnh lên. Thử lại sau.');
  }
});

// Lấy danh sách đánh giá công khai của sản phẩm theo slug, hỗ trợ lọc và phân trang.
export const publicList = asyncHandler(async (req: Request, res: Response) => {
  const { page, take, skip } = parsePagination(req.query, REVIEW_PAGE_SIZE, REVIEW_MAX_PAGE_SIZE);
  const { items, total, summary } = await reviews.publicReviews(req.params.slug as string, {
    rating: optionalInt(req.query.rating),
    hasImages: req.query.hasImages === 'true',
    sort: (typeof req.query.sort === 'string' && req.query.sort
      ? req.query.sort
      : 'newest') as ReviewSort,
    take,
    skip,
  });

  sendSuccess(res, items, { page, pageSize: take, total, summary });
});

// Lấy danh sách đánh giá cho màn hình kiểm duyệt của quản trị viên.
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  const { page, take, skip } = parsePagination(
    req.query,
    REVIEW_ADMIN_PAGE_SIZE,
    REVIEW_MAX_PAGE_SIZE * 5
  );
  const status =
    typeof req.query.status === 'string' && req.query.status
      ? (req.query.status as ReviewStatus)
      : undefined;

  const { items, total } = await moderation.adminReviews({
    status,
    rating: optionalInt(req.query.rating),
    take,
    skip,
  });

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Đếm số lượng đánh giá đang chờ duyệt để hiển thị badge thông báo cho admin.
export const pendingCount = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, { pending: await moderation.pendingReviewCount() });
});

// Đọc thời điểm cập nhật gần nhất của đánh giá mà admin đang thấy trên màn hình (chuỗi ISO đã validate)
// nhằm phát hiện xung đột nếu khách vừa sửa đánh giá trước khi admin thao tác.
const seenAt = (req: Request) => {
  const { updatedAt } = (req.body ?? {}) as { updatedAt?: string };
  return updatedAt ? new Date(updatedAt) : undefined;
};

// Duyệt hiển thị một đánh giá.
export const approve = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await moderation.approveReview(id(req), seenAt(req)));
});

// Ẩn một đánh giá khỏi trang sản phẩm.
export const hide = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await moderation.hideReview(id(req), seenAt(req)));
});

// Phản hồi (hoặc gỡ phản hồi) của cửa hàng dưới đánh giá của khách.
export const reply = asyncHandler(async (req: Request, res: Response) => {
  const text = (req.body as { reply?: unknown }).reply;
  sendSuccess(
    res,
    await moderation.replyToReview(id(req), typeof text === 'string' ? text : null)
  );
});

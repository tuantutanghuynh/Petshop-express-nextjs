// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 2/3] Xem: docs/REBUILD_INDEX.md
// Controller quản lý bài viết blog cho cả trang công khai và trang quản trị.
// Hai nguyên tắc chính: bài hẹn giờ (scheduled) được suy ra từ publishedAt trong tương lai thay
// vì lưu thành trạng thái riêng, và danh sách luôn hỗ trợ lọc theo cây danh mục của từng brand.

import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { categoryScopeIds } from '../services/categoryScope.service';
import { parsePagination } from '../utils/pagination';

// Lấy danh sách bài viết công khai có phân trang (giới hạn tối đa 50 bài/trang).
// Chỉ trả về bài có status là published và đã qua thời điểm publishedAt; lọc danh mục sẽ tự
// mở rộng sang toàn bộ danh mục con để bài ở nhánh con không bị thiếu khi xem mục cha/brand.
export const list = asyncHandler(async (req: Request, res: Response) => {
  const { categorySlug } = req.query;
  const { page, take, skip } = parsePagination(req.query, 10, 50);

  const where: Prisma.BlogPostWhereInput = {
    status: 'published',
    // Ẩn các bài viết đã hẹn giờ xuất bản trong tương lai.
    publishedAt: { lte: new Date() },
  };

  if (categorySlug && typeof categorySlug === 'string') {
    where.categoryId = { in: await categoryScopeIds(categorySlug) };
  }

  const [items, total] = await Promise.all([
    prisma.blogPost.findMany({
      where,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      include: {
        category: true,
        author: { select: { id: true, fullName: true } },
      },
      skip,
      take,
    }),
    prisma.blogPost.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Lấy chi tiết một bài viết công khai theo slug.
// Bài nháp hoặc bài hẹn giờ trong tương lai đều trả về 404 (thay vì 403) để tránh lộ đường dẫn
// bài chưa công khai; thông tin tác giả chỉ chọn id và fullName để không lộ dữ liệu nhạy cảm.
export const getBySlug = asyncHandler(async (req: Request, res: Response) => {
  const slug = req.params.slug as string;

  const post = await prisma.blogPost.findUnique({
    where: { slug },
    include: {
      category: true,
      author: { select: { id: true, fullName: true } },
    },
  });

  const isFutureScheduled =
    post && post.publishedAt && new Date(post.publishedAt) > new Date();

  if (!post || post.status !== 'published' || isFutureScheduled) {
    throw new ApiError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết');
  }

  sendSuccess(res, post);
});

// Lấy danh sách bài viết cho admin (gồm cả bản nháp và bài hẹn giờ), sắp xếp mới tạo nhất trước.
// Hỗ trợ tìm kiếm theo tiêu đề, lọc trạng thái và lọc categorySlug theo brand (bắt buộc giữ bộ
// lọc danh mục này để dashboard của brand này không hiển thị nhầm bài của brand khác).
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  const { status, categorySlug, search } = req.query;
  const { page, take, skip } = parsePagination(req.query, 20, 100);

  const where: Prisma.BlogPostWhereInput = {};

  if (search && typeof search === 'string') {
    where.title = { contains: search, mode: 'insensitive' };
  }

  // Trạng thái 'scheduled' không lưu riêng trong DB mà hiểu là published với publishedAt > hiện tại.
  if (status === 'draft') {
    where.status = 'draft';
  } else if (status === 'published') {
    where.status = 'published';
    where.publishedAt = { lte: new Date() };
  } else if (status === 'scheduled') {
    where.status = 'published';
    where.publishedAt = { gt: new Date() };
  }

  if (categorySlug && typeof categorySlug === 'string') {
    where.categoryId = { in: await categoryScopeIds(categorySlug) };
  }

  const [items, total] = await Promise.all([
    prisma.blogPost.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        category: true,
        author: { select: { id: true, fullName: true } },
      },
      skip,
      take,
    }),
    prisma.blogPost.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Tạo bài viết mới và trả về 201. Tác giả luôn lấy từ token đã xác thực (req.user.id) để tránh
// giả mạo, còn publishedAt chỉ được gán khi bài ở trạng thái published.
export const create = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa đăng nhập');
  }

  const {
    title,
    slug,
    excerpt,
    content,
    coverImageUrl,
    categoryId,
    seoTitle,
    seoDescription,
    status,
    publishedAt,
  } = req.body;

  // Kiểm tra trùng slug trước khi tạo để trả về lỗi 409 rõ ràng thay vì lỗi unique của Prisma.
  if (slug) {
    const existingSlug = await prisma.blogPost.findUnique({ where: { slug } });
    if (existingSlug) {
      throw new ApiError(409, 'SLUG_TAKEN', 'Slug đã tồn tại, vui lòng chọn slug khác');
    }
  }

  // Xác định thời điểm xuất bản: có ngày cụ thể thì hẹn giờ, không có thì đăng ngay, nháp thì null.
  let finalPublishedAt: Date | null = null;
  if (status === 'published') {
    finalPublishedAt = publishedAt ? new Date(publishedAt) : new Date();
  }

  const post = await prisma.blogPost.create({
    data: {
      title,
      slug,
      excerpt,
      content,
      coverImageUrl,
      categoryId: categoryId || null,
      seoTitle,
      seoDescription,
      authorId: req.user.id,
      status: status || 'draft',
      publishedAt: finalPublishedAt,
    },
  });

  sendSuccess(res, post, null, 201);
});

// Lấy chi tiết một bài viết theo ID cho màn hình sửa của admin (xem được cả nháp và hẹn giờ).
export const adminGetById = asyncHandler(async (req: Request, res: Response) => {
  const post = await prisma.blogPost.findUnique({
    where: { id: req.params.id as string },
    include: {
      category: true,
      author: { select: { id: true, fullName: true } },
    },
  });

  if (!post) {
    throw new ApiError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết');
  }

  sendSuccess(res, post);
});

// Cập nhật bài viết theo ID (hỗ trợ gửi từng phần dữ liệu thay đổi).
// Giữ nguyên quy tắc publishedAt như lúc tạo: ngày truyền lên được ưu tiên, chuyển sang đăng lần
// đầu sẽ lấy thời điểm hiện tại, chuyển về nháp sẽ xóa publishedAt.
export const update = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;

  const existing = await prisma.blogPost.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết');
  }

  const {
    title,
    slug,
    excerpt,
    content,
    coverImageUrl,
    categoryId,
    seoTitle,
    seoDescription,
    status,
    publishedAt,
  } = req.body;

  // Bài đã xuất bản có đường dẫn công khai đã chia sẻ/index và chưa có bảng redirect nên không
  // cho phép đổi slug (spec 2026-11-10); bài nháp vẫn được đổi bình thường.
  if (slug && slug !== existing.slug && existing.status === 'published') {
    throw new ApiError(409, 'SLUG_LOCKED', 'Bài đã đăng không đổi được đường dẫn');
  }

  // Kiểm tra trùng slug với bài khác (chỉ khi slug thực sự thay đổi để không tự đụng chính mình).
  if (slug && slug !== existing.slug) {
    const existingSlug = await prisma.blogPost.findUnique({ where: { slug } });
    if (existingSlug) {
      throw new ApiError(409, 'SLUG_TAKEN', 'Slug đã tồn tại, vui lòng chọn slug khác');
    }
  }

  const data: Prisma.BlogPostUpdateInput = {
    title,
    slug,
    excerpt,
    content,
    coverImageUrl,
    category:
      categoryId !== undefined
        ? (categoryId ? { connect: { id: categoryId } } : { disconnect: true })
        : undefined,
    seoTitle,
    seoDescription,
    status,
  };

  if (publishedAt) {
    data.publishedAt = new Date(publishedAt);
  } else if (status === 'published' && existing.status !== 'published') {
    data.publishedAt = new Date();
  } else if (status === 'draft') {
    data.publishedAt = null;
  }

  const post = await prisma.blogPost.update({ where: { id }, data });
  sendSuccess(res, post);
});

// Xóa vĩnh viễn một bài viết theo ID (không soft delete để đường dẫn cũ trả về 404).
export const remove = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;

  // Kiểm tra bài viết tồn tại trước khi xóa để trả về 404 thay vì lỗi 500 từ Prisma.
  const existing = await prisma.blogPost.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết');
  }

  await prisma.blogPost.delete({ where: { id } });
  sendSuccess(res, { message: 'Đã xoá bài viết' });
});

export default {
  list,
  getBySlug,
  adminList,
  adminGetById,
  create,
  update,
  remove,
};

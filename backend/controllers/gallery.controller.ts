// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 3/3] Xem: docs/REBUILD_INDEX.md
// Controller CRUD cho thư viện ảnh (gallery). File ảnh được upload riêng qua upload.controller
// và truyền URL sang đây; các bản ghi cũ trước khi dùng Cloudinary vẫn trỏ tới `/uploads/...`
// nên các thao tác ghi/xoá có thêm logic dọn file vật lý trên ổ đĩa.

import type { Request, Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { categoryScopeIds } from '../services/categoryScope.service';
import { parsePagination } from '../utils/pagination';
import { logger } from '../utils/logger';

// Lấy danh sách ảnh thư viện có phân trang (tối đa 50 ảnh/trang), sắp xếp theo `position`
// và hỗ trợ lọc theo nhánh `categorySlug` (mở rộng xuống toàn bộ danh mục con).
export const list = asyncHandler(async (req: Request, res: Response) => {
  const { categorySlug } = req.query;
  const { page, take, skip } = parsePagination(req.query, 10, 50);

  const where: { categoryId?: { in: string[] } } = {};
  if (categorySlug && typeof categorySlug === 'string') {
    where.categoryId = { in: await categoryScopeIds(categorySlug) };
  }

  const [items, total] = await Promise.all([
    prisma.galleryItem.findMany({
      where,
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      include: { category: true },
      skip,
      take,
    }),
    prisma.galleryItem.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Tạo bản ghi ảnh thư viện mới từ URL đã upload và trả về 201.
// `position` mặc định 0 để tránh null khi sắp xếp; `altText` dùng cho SEO ảnh và screen reader.
export const create = asyncHandler(async (req: Request, res: Response) => {
  const { title, imageUrl, altText, categoryId, position } = req.body;
  const item = await prisma.galleryItem.create({
    data: {
      title,
      imageUrl,
      altText,
      categoryId: categoryId || null,
      position: position ?? 0,
    },
  });
  sendSuccess(res, item, null, 201);
});

// Lấy chi tiết một ảnh theo ID (dùng cho form chỉnh sửa của admin; gallery không có trạng thái nháp).
export const getById = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const item = await prisma.galleryItem.findUnique({ where: { id } });
  if (!item) {
    throw new ApiError(404, 'GALLERY_ITEM_NOT_FOUND', 'Không tìm thấy ảnh');
  }
  sendSuccess(res, item);
});

const UPLOADS_DIR = path.resolve(__dirname, '..', 'public', 'uploads');

// Xoá file vật lý ứng với đường dẫn cục bộ cũ `/uploads/<name>` (bỏ qua URL Cloudinary).
// Chống path traversal: đường dẫn sau khi resolve bắt buộc nằm trong UPLOADS_DIR để tránh
// chuỗi `../` xoá nhầm file hệ thống. Nếu file không còn trên đĩa thì chỉ ghi log, không chặn luồng chính.
async function deleteLocalUpload(imageUrl: string | null): Promise<void> {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) {
    return;
  }

  const filePath = path.resolve(UPLOADS_DIR, imageUrl.slice('/uploads/'.length));
  if (!filePath.startsWith(UPLOADS_DIR + path.sep)) {
    logger.warn({ imageUrl }, 'Bỏ qua xoá file ngoài thư mục uploads');
    return;
  }

  try {
    await fs.unlink(filePath);
  } catch (err) {
    logger.error({ err, filePath }, 'Lỗi khi xoá file ảnh');
  }
}

// Cập nhật thông tin ảnh (giữ nguyên giá trị cũ cho các trường không truyền lên để tránh ghi đè rỗng).
// Nếu ảnh bị thay thế bằng URL mới và ảnh cũ là file cục bộ `/uploads/` thì dọn file cũ trên đĩa.
export const update = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const { title, imageUrl, altText, categoryId, position } = req.body;

  const existing = await prisma.galleryItem.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'GALLERY_ITEM_NOT_FOUND', 'Không tìm thấy ảnh');
  }

  const updated = await prisma.galleryItem.update({
    where: { id },
    data: {
      title: title !== undefined ? title : existing.title,
      imageUrl: imageUrl || existing.imageUrl,
      altText: altText || existing.altText,
      categoryId: categoryId !== undefined ? categoryId : existing.categoryId,
      position: position !== undefined ? position : existing.position,
    },
  });

  // Chỉ xoá file cũ sau khi đã lưu URL mới thành công để lỗi DB không làm mất ảnh đang dùng
  if (updated.imageUrl !== existing.imageUrl) {
    await deleteLocalUpload(existing.imageUrl);
  }
  sendSuccess(res, updated);
});

// Xoá ảnh thư viện và dọn file cục bộ tương ứng nếu có.
// Cố ý xoá file trước rồi mới xoá bản ghi DB: nếu sự cố xảy ra ở giữa thì ảnh lỗi dễ bị phát hiện
// và xử lý, thay vì để lại file mồ côi âm thầm chiếm dung lượng ổ đĩa.
export const remove = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const existing = await prisma.galleryItem.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'GALLERY_ITEM_NOT_FOUND', 'Không tìm thấy ảnh');
  }

  // Xoá file vật lý trên ổ cứng nếu imageUrl là đường dẫn cục bộ
  await deleteLocalUpload(existing.imageUrl);

  // Xoá bản ghi trong cơ sở dữ liệu
  await prisma.galleryItem.delete({ where: { id } });

  sendSuccess(res, { message: 'Đã xoá ảnh' });
});

export default { list, create, getById, update, remove };

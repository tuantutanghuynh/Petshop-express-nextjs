// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 5/7] Xem: docs/REBUILD_INDEX.md
// Controller quản lý cây danh mục và các định nghĩa thuộc tính kỹ thuật của danh mục.
// Mỗi thương hiệu (Gốm sứ, Petshop) là một danh mục gốc, các danh mục con gắn qua `parentId`
// để tách biệt dữ liệu của hai storefront dùng chung một cơ sở dữ liệu.

import type { Request, Response } from 'express';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import {
  createShopCategory,
  deleteShopCategory,
  listShopCategories,
  reorderShopCategories,
  resolveCategorySlug,
  updateShopCategory,
} from '../services/categoryAdmin.service';

// Trả về toàn bộ danh mục kèm định nghĩa thuộc tính, sắp xếp theo `sortOrder` rồi tên.
// Cố tình không lọc hay phân trang vì bảng ít bản ghi và mỗi frontend tự lấy nhánh của mình
// qua `BRAND_CATEGORY_SLUG`. Lưu ý: giao diện admin chọn danh mục phải tự lọc theo brand để
// tránh gán nhầm nội dung sang thương hiệu khác.
export const list = asyncHandler(async (req: Request, res: Response) => {
  const categories = await prisma.category.findMany({
    include: { attributes: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  sendSuccess(res, categories);
});

// Lấy phạm vi danh mục thuộc thương hiệu hiện tại (spec 2026-10-20 admin categories).
// Các route quản trị bên dưới đều chạy qua `resolveBrand` nên `req.brand.categoryIds` chứa
// danh mục gốc của brand cùng toàn bộ con cháu; các luật phạm vi/độ sâu/vòng lặp/slug nằm ở
// categoryAdmin.service.ts.
const scope = (req: Request) => ({ shopIds: req.brand?.categoryIds ?? [] });

// Lấy cây danh mục trong phạm vi thương hiệu hiện tại cho trang quản trị.
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await listShopCategories(scope(req)));
});

// Tạo danh mục mới dưới một danh mục cha của shop (xếp cuối các mục cùng cấp) và trả về 201.
export const create = asyncHandler(async (req: Request, res: Response) => {
  const { name, slug, description, parentId } = req.body;
  sendSuccess(
    res,
    await createShopCategory(scope(req), { name, slug, description, parentId }),
    null,
    201,
  );
});

// Cập nhật tên, mô tả, danh mục cha hoặc slug; slug cũ vẫn được giữ để chuyển hướng 308.
export const update = asyncHandler(async (req: Request, res: Response) => {
  const { name, slug, description, parentId } = req.body;
  sendSuccess(
    res,
    await updateShopCategory(scope(req), req.params.id as string, {
      name,
      slug,
      description,
      parentId,
    }),
  );
});

// Xoá danh mục thuộc phạm vi shop hiện tại.
export const remove = asyncHandler(async (req: Request, res: Response) => {
  await deleteShopCategory(scope(req), req.params.id as string);
  sendSuccess(res, { message: 'Đã xoá danh mục' });
});

// Cập nhật thứ tự sắp xếp của các danh mục con trong cùng một danh mục cha.
export const reorder = asyncHandler(async (req: Request, res: Response) => {
  await reorderShopCategories(scope(req), req.body.parentId, req.body.ids);
  sendSuccess(res, { message: 'Đã lưu thứ tự' });
});

// API công khai: tra cứu slug hiện tại của danh mục đã đổi tên để storefront chuyển hướng 308.
export const resolve = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, { slug: await resolveCategorySlug(req.params.slug as string) });
});

// --- Thuộc tính của danh mục ---------------------------------------------------------
//
// Mỗi danh mục tự khai những thông số mà sản phẩm trong đó cần có (chiều cao, khối lượng,
// nhiệt độ nung...). Sản phẩm lưu giá trị vào cột JSON `attributes` theo đúng `attributeKey`
// ở đây. Tách làm hai tầng như vậy để bảng thông số trên trang sản phẩm là dữ liệu thật của
// từng món, thay vì một đoạn chữ viết cứng dùng chung cho mọi sản phẩm.

const ATTRIBUTE_TYPES = ['text', 'number'];
const ATTRIBUTE_LABEL_MAX = 100;

// Sinh khoá kỹ thuật từ nhãn tiếng Việt (bỏ dấu, đổi khoảng trắng thành gạch dưới) để admin
// chỉ cần nhập nhãn hiển thị mà không lo gõ sai khoá.
function slugifyKey(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Lấy danh sách định nghĩa thông số của một danh mục theo thứ tự tên tăng dần.
export const listAttributes = asyncHandler(async (req: Request, res: Response) => {
  const categoryId = req.params.id as string;
  const rows = await prisma.categoryAttribute.findMany({
    where: { categoryId },
    orderBy: { attributeLabel: 'asc' },
  });
  sendSuccess(res, rows);
});

// Thêm một định nghĩa thông số mới cho danh mục (kiểm tra đầu vào, sinh khoá và chống trùng).
export const createAttribute = asyncHandler(async (req: Request, res: Response) => {
  const categoryId = req.params.id as string;
  const { attributeLabel, attributeType = 'text' } = req.body;

  // Kiểm tra tên hiển thị và kiểu dữ liệu hợp lệ
  if (typeof attributeLabel !== 'string' || !attributeLabel.trim()) {
    throw new ApiError(400, 'MISSING_LABEL', 'Vui lòng nhập tên thông số.');
  }
  if (attributeLabel.trim().length > ATTRIBUTE_LABEL_MAX) {
    throw new ApiError(
      400,
      'INVALID_LABEL',
      `Tên thông số tối đa ${ATTRIBUTE_LABEL_MAX} ký tự.`,
    );
  }
  if (!ATTRIBUTE_TYPES.includes(attributeType)) {
    throw new ApiError(400, 'INVALID_TYPE', 'Kiểu dữ liệu không hợp lệ.');
  }

  // Đảm bảo danh mục cha tồn tại trước khi gắn thuộc tính
  const category = await prisma.category.findUnique({ where: { id: categoryId } });
  if (!category) {
    throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Không tìm thấy danh mục.');
  }

  // Tạo khoá kỹ thuật từ nhãn và kiểm tra trùng trong cùng danh mục
  const attributeKey = slugifyKey(attributeLabel);
  if (!attributeKey) {
    throw new ApiError(
      400,
      'INVALID_LABEL',
      'Tên thông số phải có ít nhất một chữ cái hoặc số.',
    );
  }

  const existing = await prisma.categoryAttribute.findFirst({
    where: { categoryId, attributeKey },
  });
  if (existing) {
    throw new ApiError(409, 'ATTRIBUTE_EXISTS', 'Danh mục đã có thông số này.');
  }

  const created = await prisma.categoryAttribute.create({
    data: {
      categoryId,
      attributeKey,
      attributeLabel: attributeLabel.trim(),
      attributeType,
    },
  });

  sendSuccess(res, created, null, 201);
});

// Xoá định nghĩa thông số khỏi danh mục mà không đụng tới giá trị đã lưu trong `product.attributes`.
// Dữ liệu cũ vẫn nằm trong JSON và sẽ tự hiện lại nếu admin tạo lại thông số cùng tên, giúp
// tránh mất số liệu hàng loạt khi bấm nhầm.
export const removeAttribute = asyncHandler(async (req: Request, res: Response) => {
  const categoryId = req.params.id as string;
  const attributeId = req.params.attributeId as string;

  const { count } = await prisma.categoryAttribute.deleteMany({
    where: { id: attributeId, categoryId },
  });
  if (count === 0) {
    throw new ApiError(404, 'ATTRIBUTE_NOT_FOUND', 'Không tìm thấy thông số.');
  }

  sendSuccess(res, { message: 'Đã xoá thông số.' });
});

export default { list, create, listAttributes, createAttribute, removeAttribute };

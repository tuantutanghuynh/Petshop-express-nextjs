// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 3/7] Xem: docs/REBUILD_INDEX.md
// Middleware xác định thương hiệu (storefront) gọi API và gắn thông tin vào `req.brand`.
// Một backend phục vụ chung nhiều cửa hàng (gomsu, petshop) trên cùng DB nên giỏ hàng và đơn hàng
// cần gắn nguồn thương hiệu để tách biệt dữ liệu.

import type { Request, Response, NextFunction } from 'express';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { categorySubtreeIds } from '../utils/categoryTree';

// Đọc header `X-Brand-Slug`, xác thực đây là danh mục gốc hợp lệ và lấy toàn bộ ID danh mục con.
// Cố tình không đặt giá trị mặc định để báo lỗi ngay khi client quên gửi header, tránh ghi nhầm đơn sang shop khác.
// `categoryIds` bao gồm nút gốc và toàn bộ cây con (sản phẩm nằm ở cấp lá thứ 3 — ADR-016) để kiểm tra quyền sở hữu.
// Đọc toàn bộ cây danh mục trong 1 query và không cache để mọi thay đổi từ admin/seed có hiệu lực ngay.
export const resolveBrand = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const slug = req.get('X-Brand-Slug');
    if (!slug) {
      throw new ApiError(400, 'BRAND_REQUIRED', 'Thiếu header X-Brand-Slug');
    }

    // Tải toàn bộ danh mục trong một lượt truy vấn rồi tìm nút gốc trên bộ nhớ
    const all = await prisma.category.findMany({
      select: { id: true, slug: true, parentId: true },
    });
    const category = all.find((c) => c.slug === slug);
    if (!category || category.parentId !== null) {
      throw new ApiError(404, 'BRAND_NOT_FOUND', 'Không tìm thấy thương hiệu');
    }

    req.brand = {
      slug: category.slug,
      categoryIds: categorySubtreeIds(all, category.id),
    };

    next();
  }
);

export default resolveBrand;

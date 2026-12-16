// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 6/10] Xem: docs/REBUILD_INDEX.md
// Middleware phân quyền dựa trên cột `role` của User (toàn bộ tầng phân quyền của dự án).
// Luôn chạy sau `authenticate` để bảo vệ các endpoint giới hạn như trang quản trị.

import type { RequestHandler } from 'express';
import ApiError from '../utils/ApiError';

// Tạo middleware kiểm tra người dùng thuộc một trong các vai trò được phép (vd: `requireRole('admin')`).
// Phân biệt rõ 401 (chưa đăng nhập) và 403 (đã đăng nhập nhưng sai quyền).
// Lưu ý: bắt buộc đặt sau `authenticate`, nếu gắn riêng lẻ sẽ để lộ endpoint cho khách ẩn danh.
export function requireRole(...allowedRoles: string[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'UNAUTHENTICATED', 'Chưa đăng nhập'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, 'FORBIDDEN', 'Không đủ quyền truy cập'));
    }

    next();
  };
}

export default requireRole;

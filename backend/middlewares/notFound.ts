// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 14/18] Xem: docs/REBUILD_INDEX.md
// Middleware catch-all đặt sau tất cả route thực tế trong app.js.
// Chuyển trạng thái không khớp route nào thành định dạng lỗi JSON chuẩn thay vì trang HTML mặc định của Express.

import type { Request, Response, NextFunction } from 'express';
import ApiError from '../utils/ApiError';

// Ném ApiError 404 kèm đường dẫn được gọi (`req.originalUrl`) sang `next` để errorHandler định dạng.
// Lưu ý thứ tự mount: bắt buộc đặt sau toàn bộ route nhưng trước errorHandler — nếu đặt sớm hơn sẽ nuốt
// mất các route phía dưới (như sự cố trước đây khiến toàn bộ ảnh ở static `/uploads` bị 404).
export function notFound(req: Request, res: Response, next: NextFunction) {
  next(new ApiError(404, 'NOT_FOUND', `Route ${req.originalUrl} không tồn tại`));
}

export default notFound;

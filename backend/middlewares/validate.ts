// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 13/18] Xem: docs/REBUILD_INDEX.md
// Cầu nối giữa `express-validator` và chuẩn trả lỗi `ApiError` của hệ thống.
// Đặt ở cuối mảng validator trên mỗi route để chặn request sai dữ liệu trước khi vào controller.

import type { Request, Response, NextFunction } from 'express';
import { validationResult, type ValidationError } from 'express-validator';
import ApiError from '../utils/ApiError';

// Chỉ giữ lại thông tin rule bị lỗi, bỏ trường `value` mà client gửi lên
// để tránh vô tình trả ngược dữ liệu nhạy cảm (như mật khẩu bị từ chối) trong response.
const publicError = (e: ValidationError) =>
  e.type === 'field'
    ? { type: e.type, path: e.path, msg: e.msg, location: e.location }
    : { type: e.type, msg: e.msg };

// Gom toàn bộ lỗi do các rule express-validator trước đó ghi nhận và trả 422 `VALIDATION_ERROR`
// kèm danh sách chi tiết trong `details` để frontend hiển thị đúng trường sai.
// Lưu ý: các rule express-validator chỉ ghi nhận lỗi chứ không tự dừng request, nên thiếu middleware
// này dữ liệu sai sẽ lọt thẳng xuống controller/Prisma.
export function validate(req: Request, res: Response, next: NextFunction) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return next(
      new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ', errors.array().map(publicError))
    );
  }

  next();
}

export default validate;

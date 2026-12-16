// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 14/18] Xem: docs/REBUILD_INDEX.md
// Middleware xử lý lỗi tập trung đặt cuối cùng trong chuỗi middleware của ứng dụng.
// Mọi lỗi từ controller, asyncHandler hoặc Express đều đi qua đây để trả về chuẩn `{ data, meta, error }`.

import type { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';
import ApiError from '../utils/ApiError';

// Lấy mã lỗi gốc của PostgreSQL (SQLSTATE) bên trong lỗi Prisma nếu driver có truyền ra.
function sqlState(err: unknown): string | undefined {
  const meta = (
    err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } } | null
  )?.meta;
  return meta?.driverAdapterError?.cause?.originalCode ??
    (err as { cause?: { originalCode?: string } } | null)?.cause?.originalCode;
}

// Tập mã lỗi khi database hủy và rollback transaction tạm thời (có thể thử lại an toàn):
// - Prisma: P2024 (hết kết nối rảnh), P2028 (quá thời gian transaction), P2034 (xung đột ghi).
// - PostgreSQL: 40P01 (deadlock), 40001 (serialization failure), 55P03 (lock not available), 57014 (statement timeout).
const RETRYABLE_PRISMA = new Set(['P2024', 'P2028', 'P2034']);
const RETRYABLE_SQL = new Set(['40P01', '40001', '55P03', '57014']);

// Kiểm tra xem lỗi database có thuộc nhóm xung đột/bận tạm thời có thể thử lại hay không.
function isRetryable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError && RETRYABLE_PRISMA.has(err.code)) {
    return true;
  }
  return RETRYABLE_SQL.has(sqlState(err) ?? '');
}

// Chuyển đổi các lỗi đã biết do phía client hoặc xung đột DB sang đúng mã 4xx/503 thay vì để rơi vào 500:
// - body-parser: JSON sai cú pháp (400), body vượt giới hạn dung lượng (413).
// - multer: file tải lên vượt giới hạn trong middlewares/upload.ts (413).
// - Prisma P2002: trùng khóa unique do race condition check-then-insert (409).
// - Prisma P2025: bản ghi cần thao tác vừa bị xóa (404).
// - Prisma P2003 / SQLSTATE 23503: dữ liệu liên quan bị xóa hoặc đang bị tham chiếu (409).
// - Lỗi DB tạm thời (isRetryable): trả 503 báo hệ thống bận, chưa lưu gì để client thử lại.
// - PrismaClientValidationError: truyền sai kiểu dữ liệu vào truy vấn (422 VALIDATION_ERROR).
// Các lỗi còn lại trả null để rơi về 500 vì đó là lỗi thực sự của server.
function toClientError(err: unknown): ApiError | null {
  const bodyError = err as { type?: string };
  if (bodyError?.type === 'entity.parse.failed') {
    return new ApiError(400, 'MALFORMED_JSON', 'Dữ liệu gửi lên không phải JSON hợp lệ');
  }

  if (bodyError?.type === 'entity.too.large') {
    return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn');
  }

  if (err instanceof MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return new ApiError(413, 'FILE_TOO_LARGE', 'Ảnh quá lớn, tối đa 15MB');
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    return new ApiError(409, 'DUPLICATE', 'Dữ liệu này đã tồn tại');
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    return new ApiError(404, 'NOT_FOUND', 'Không tìm thấy dữ liệu, có thể vừa bị xoá');
  }

  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    (err.code === 'P2003' || sqlState(err) === '23503')
  ) {
    return new ApiError(
      409,
      'RELATED_DATA_CHANGED',
      'Dữ liệu liên quan vừa thay đổi hoặc còn đang được dùng, vui lòng tải lại'
    );
  }

  if (isRetryable(err)) {
    return new ApiError(503, 'TRY_AGAIN', 'Hệ thống đang bận, vui lòng thử lại');
  }

  if (err instanceof Prisma.PrismaClientValidationError) {
    return new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ');
  }

  return null;
}

// Định dạng mọi lỗi thành HTTP response chuẩn.
// Lỗi ApiError được chủ động ném nên trả đúng status/code/message; lỗi bất ngờ chỉ ghi log server
// và trả 500 chung nhằm tránh lộ tên bảng, đường dẫn file hay cấu trúc SQL cho kẻ tấn công.
// Lưu ý bắt buộc: Express chỉ nhận diện error handler khi khai báo đủ đúng 4 tham số nên phải giữ `next`.
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  const known = err instanceof ApiError ? err : toClientError(err);
  if (known) {
    // Lỗi 503 từ DB hiếm khi xuất hiện đơn lẻ; nếu lặp lại nhiều chứng tỏ DB gặp sự cố nên cần ghi log cảnh báo.
    if (known.status === 503 && known !== err) {
      req.log.warn({ err }, 'database busy or conflict');
    }

    return res.status(known.status).json({
      data: null,
      meta: null,
      error: { code: known.code, message: known.message, details: known.details },
    });
  }

  // Ghi log kèm request id (X-Request-Id trong response) để đối chiếu khi khách báo lỗi;
  // phía client chỉ nhận thông báo chung bên dưới.
  req.log.error({ err }, 'unhandled error');
  return res.status(500).json({
    data: null,
    meta: null,
    error: { code: 'INTERNAL_ERROR', message: 'Đã có lỗi xảy ra', details: null },
  });
}

export default errorHandler;

import type { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';
import ApiError from '../utils/ApiError';

// The PostgreSQL error code behind a Prisma error, when the driver passed one on.
function sqlState(err: unknown): string | undefined {
  const meta = (err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } } | null)?.meta;
  return meta?.driverAdapterError?.cause?.originalCode ?? (err as { cause?: { originalCode?: string } } | null)?.cause?.originalCode;
}

// The database gave this transaction up and rolled it back. Prisma: P2024 no free connection in
// time, P2028 transaction timed out, P2034 write conflict. PostgreSQL: 40P01 deadlock, 40001
// serialization failure, 55P03 lock not available, 57014 statement timeout.
const RETRYABLE_PRISMA = new Set(['P2024', 'P2028', 'P2034']);
const RETRYABLE_SQL = new Set(['40P01', '40001', '55P03', '57014']);
function isRetryable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError && RETRYABLE_PRISMA.has(err.code)) return true;
  return RETRYABLE_SQL.has(sqlState(err) ?? '');
}

// Known failures that are the CLIENT's doing, translated into the 4xx they really are. Without
// this they all fell through to the generic 500 below, so a customer double-clicking "register"
// or a script posting a field as an array saw "server error" for something that is not one.
//   - body-parser: malformed JSON (400) and a body over the size limit (413);
//   - multer: an uploaded file over the size cap in middlewares/upload.ts (413);
//   - Prisma P2002: a unique index rejected a duplicate that slipped past a check-then-insert
//     (two requests checked "slug free" at the same moment) — that is a conflict, 409;
//   - PrismaClientValidationError: a value of the wrong type reached a query (an array where a
//     string belongs, an Invalid Date) — the same 422 VALIDATION_ERROR the validate middleware uses.
//   - Prisma P2025: the row to change was deleted a moment ago (404); P2003: it points at a row that
//     was deleted, or is still pointed at (409).
// Busy or conflicting database work (see isRetryable) is a 503: nothing was saved, trying again works.
// Everything else stays a 500, because then it really is our bug.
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
  if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2003' || sqlState(err) === '23503')) {
    return new ApiError(409, 'RELATED_DATA_CHANGED', 'Dữ liệu liên quan vừa thay đổi hoặc còn đang được dùng, vui lòng tải lại');
  }
  if (isRetryable(err)) {
    return new ApiError(503, 'TRY_AGAIN', 'Hệ thống đang bận, vui lòng thử lại');
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    return new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ');
  }
  return null;
}

// The last middleware in the chain and the only place that formats error responses. Every
// failure in the app — thrown by a controller, forwarded by asyncHandler, or raised by
// Express itself — ends up here and leaves as the standard `{ data, meta, error }` envelope.

// Turns any error into an HTTP response. Errors that are instances of ApiError were raised
// deliberately, so their status, code and message are trusted and sent to the client as-is.
// Anything else is an unexpected bug (a Prisma failure, a typo, a bad payload) — it gets
// logged to the server and answered with a generic 500, because raw error text and stack
// traces can leak table names, file paths and query structure to an attacker. Express only
// treats a middleware as an error handler if it declares exactly four parameters, so `next`
// must stay in the signature even though it is never called.
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  const known = err instanceof ApiError ? err : toClientError(err);
  if (known) {
    // Rare one by one; many of them mean the database is in trouble, so they must show in the logs.
    if (known.status === 503 && known !== err) req.log.warn({ err }, 'database busy or conflict');
    return res.status(known.status).json({
      data: null,
      meta: null,
      error: { code: known.code, message: known.message, details: known.details },
    });
  }

  // Logged with the request id (X-Request-Id in the response), so a customer's report can be
  // matched to this line; the client only sees the generic message below.
  req.log.error({ err }, 'unhandled error');
  return res.status(500).json({
    data: null,
    meta: null,
    error: { code: 'INTERNAL_ERROR', message: 'Đã có lỗi xảy ra', details: null },
  });
}

export default errorHandler;

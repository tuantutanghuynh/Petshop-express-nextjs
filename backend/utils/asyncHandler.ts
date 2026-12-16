// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 6/18] Xem: docs/REBUILD_INDEX.md
// Wrapper kết nối các controller bất đồng bộ vào chuỗi xử lý lỗi tập trung của Express.
// Mọi controller trong dự án cần được bọc qua hàm này để lỗi luôn đi tới `middlewares/errorHandler.ts`.

import type { Request, Response, NextFunction, RequestHandler } from 'express';

// Nhận một controller `fn` và trả về Express middleware tự động chuyển mọi Promise bị reject sang `next`.
// Lưu ý quan trọng: nếu không bọc controller async, một lệnh `await prisma.x()` thất bại có thể khiến
// request treo vô hạn mà không có response hay log (Express 5 không tự bắt Promise reject từ async
// handler trong cấu hình này). Dùng `Promise.resolve(...)` để hoạt động được với cả handler đồng bộ.
export function asyncHandler<
  P = any,
  ResBody = any,
  ReqBody = any,
  ReqQuery = any,
>(
  fn: (
    req: Request<P, ResBody, ReqBody, ReqQuery>,
    res: Response<ResBody>,
    next: NextFunction,
  ) => Promise<unknown> | unknown,
): RequestHandler<P, ResBody, ReqBody, ReqQuery> {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export default asyncHandler;

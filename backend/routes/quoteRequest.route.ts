// [Giai đoạn 6B — Backend: Liên hệ & Tư vấn Báo giá (Leads) | Bước 3/3] Xem: docs/REBUILD_INDEX.md
// Khai báo các route API cho yêu cầu báo giá (khách gửi/xem yêu cầu của mình và admin quản lý).

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ipBucket } from '../middlewares/rateLimitKeys';
import ApiError from '../utils/ApiError';
import authenticate from '../middlewares/authenticate';
import optionalAuthenticate from '../middlewares/optionalAuthenticate';
import validate from '../middlewares/validate';
import { emailField, textField } from '../utils/publicForm';
import requireRole from '../middlewares/requireRole';
import resolveBrand from '../middlewares/resolveBrand';
import * as ctrl from '../controllers/quoteRequest.controller';

const router = Router();

// Bước kiểm tra đăng nhập phải chạy TRƯỚC resolveBrand: kiểm tra token không tốn query DB,
// trong khi resolveBrand phải truy vấn bảng Category. Nếu đảo ngược, request ẩn danh vào /admin/*
// sẽ đánh vào DB trước (và trả 500 thay vì 401 khi DB gặp sự cố).
router.use('/admin', authenticate, requireRole('admin'));
router.use('/mine', authenticate);

// Giới hạn tần suất gửi báo giá: rộng tay hơn form liên hệ (5 lượt) vì khách hỏi nhiều món là
// bình thường, nhưng vẫn đủ chặn bot spam. Tính theo IP thật của khách kể cả khi đi qua Next.js
// BFF (X-Client-IP + secret), tránh dùng req.ip khiến mọi khách bị gom chung vào IP server Next.js.
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  keyGenerator: ipBucket,
  max: 10,
  // Trả lỗi qua ApiError để form frontend đọc được error.message thay vì phản hồi thô của limiter.
  handler: (_req, _res, next) =>
    next(
      new ApiError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau 15 phút.',
      ),
    ),
});

// Đặt limiter trước resolveBrand để chặn lưu lượng spam ngay mà không chạm vào DB.
router.post('/', submitLimiter);

// Mọi endpoint ở đây đều cần xác định storefront để tách biệt dữ liệu yêu cầu giữa các cửa hàng.
router.use(resolveBrand);

// Gửi yêu cầu báo giá công khai (có thể đính kèm tài khoản nếu khách đang đăng nhập).
router.post(
  '/',
  [
    textField('customerName', 100, 'Họ tên'),
    textField('phone', 30, 'Số điện thoại'),
    textField('address', 300, 'Địa chỉ'),
    emailField(),
    textField('note', 1000, 'Ghi chú'),
    validate,
  ],
  optionalAuthenticate,
  ctrl.submit,
);

// Danh sách yêu cầu của chính người dùng — bắt buộc đăng nhập (đã gắn middleware ở đầu file).
router.get('/mine', ctrl.listMine);

// Các endpoint quản trị yêu cầu báo giá (đã kiểm tra quyền admin ở đầu file).
router.get('/admin/list', ctrl.adminList);
router.get('/admin/stats', ctrl.stats);
router.patch('/admin/:id/status', ctrl.updateStatus);
router.delete('/admin/:id', ctrl.remove);

export default router;

// [Giai đoạn 6B — Backend: Liên hệ & Tư vấn Báo giá (Leads) | Bước 2/3] Xem: docs/REBUILD_INDEX.md
// Định tuyến API form liên hệ: khách gửi tin nhắn có chống spam và admin quản lý danh sách.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ipBucket } from '../middlewares/rateLimitKeys';
import ApiError from '../utils/ApiError';
import * as contactController from '../controllers/contact.controller';
import authenticate from '../middlewares/authenticate';
import validate from '../middlewares/validate';
import { emailField, textField } from '../utils/publicForm';
import requireRole from '../middlewares/requireRole';

const router = Router();

// Giới hạn tần suất chống spam (tối đa 5 request / 15 phút cho mỗi IP khách).
// Dùng ipBucket để lấy đúng IP thật ngay cả khi đi qua Next.js BFF (X-Client-IP + secret);
// nếu chỉ dùng req.ip thì mọi khách sẽ dùng chung hạn mức của server Next.js.
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  keyGenerator: ipBucket,
  max: 5,
  // Trả lỗi qua ApiError để form hiển thị được error.message (phản hồi mặc định không có).
  handler: (_req, _res, next) =>
    next(
      new ApiError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'Bạn đã gửi quá nhiều tin nhắn. Vui lòng thử lại sau 15 phút.'
      )
    ),
});

// Khách truy cập gửi form liên hệ (công khai).
router.post(
  '/',
  contactLimiter,
  [
    textField('name', 100, 'Họ tên'),
    emailField(),
    textField('phone', 30, 'Số điện thoại'),
    textField('subject', 200, 'Chủ đề'),
    textField('message', 5000, 'Nội dung'),
    validate,
  ],
  contactController.submitContact,
);

// Các route quản trị liên hệ (yêu cầu quyền admin).
router.use('/admin', authenticate, requireRole('admin'));
router.get('/admin/list', contactController.adminList);
router.patch('/admin/:id/read', contactController.markAsRead);
router.delete('/admin/:id', contactController.remove);

export default router;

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

// The sign-in checks run BEFORE resolveBrand: checking a token costs no database round-trip, while
// resolveBrand queries Category. In the reverse order every anonymous probe of /admin/* hit the
// database first (and answered 500 instead of 401 whenever the database was unavailable).
router.use('/admin', authenticate, requireRole('admin'));
router.use('/mine', authenticate);

// Rộng tay hơn form liên hệ (5 lượt) vì khách hỏi giá nhiều món trong một buổi là bình thường,
// nhưng vẫn đủ chặt để một con bot không đổ rác vào danh sách nhân viên phải gọi.
// Keyed by the visitor's IP, also when the form is relayed by the Next.js BFF (X-Client-IP + secret);
// req.ip alone would make every visitor share the Next.js server's bucket.
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  keyGenerator: ipBucket,
  max: 10,
  // Through ApiError: the form shows error.message, which a plain limiter answer does not have.
  handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMIT_EXCEEDED', 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau 15 phút.')),
});

// Before the brand lookup, so a flood of requests is turned away without touching the database.
router.post('/', submitLimiter);

// Mọi endpoint ở đây đều cần biết yêu cầu thuộc storefront nào, kể cả đường công khai — nếu
// không thì khi storefront thứ hai chạy, hai bên sẽ đọc lẫn yêu cầu của nhau.
router.use(resolveBrand);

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

// Đơn của chính mình — bắt buộc đăng nhập (kiểm tra ở đầu file), khác đường gửi ở trên.
router.get('/mine', ctrl.listMine);

router.get('/admin/list', ctrl.adminList);
router.get('/admin/stats', ctrl.stats);
router.patch('/admin/:id/status', ctrl.updateStatus);
router.delete('/admin/:id', ctrl.remove);

export default router;

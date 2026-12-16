// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 8/10] Xem: docs/REBUILD_INDEX.md
// Khai báo các route xác thực tài khoản (đăng ký, đăng nhập, refresh token, đăng xuất,
// lấy thông tin cá nhân và đặt lại mật khẩu) kèm giới hạn tần suất và kiểm tra đầu vào.

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ipBucket } from '../middlewares/rateLimitKeys';
import ApiError from '../utils/ApiError';
import { body } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import * as ctrl from '../controllers/auth.controller';

const router = Router();

// Lớp chặn dò mật khẩu / spam email theo IP: tối đa 10 lần trong 15 phút.
// Rate limiter toàn cục (100 / 15 phút) quá lỏng cho nhóm endpoint xác thực chưa đăng nhập.
// Luôn tính theo IP thật của khách kể cả khi qua Next.js BFF; không miễn trừ bằng internal secret.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipBucket,
  handler: (_req, _res, next) => {
    next(new ApiError(429, 'RATE_LIMITED', 'Bạn thử quá nhiều lần. Vui lòng thử lại sau 15 phút.'));
  },
});

// Lớp chặn thứ hai theo từng email để chống tấn công xoay nhiều IP né giới hạn phía trên.
// Chạy sau middleware validate để dùng đúng email đã chuẩn hoá và trả lỗi giống nhau cho mọi email.
const perEmail = (
  limit: number,
  windowMs: number,
  skipSuccessfulRequests: boolean,
  message: string
) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator: (req) => `email:${req.body.email}`,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', message)),
  });

// Chỉ đếm các lần đăng nhập thất bại; ngưỡng đủ cao để người lạ khó cố tình khoá tài khoản chủ sở hữu
const loginEmailLimiter = perEmail(
  50,
  15 * 60 * 1000,
  true,
  'Tài khoản này bị thử sai quá nhiều lần. Vui lòng thử lại sau 15 phút.'
);

const resetEmailLimiter = perEmail(
  5,
  60 * 60 * 1000,
  false,
  'Bạn đã yêu cầu nhiều lần. Kiểm tra hộp thư, hoặc thử lại sau một giờ.'
);

// Chặn kiểu mảng cho email vì express-validator áp dụng validator lên từng phần tử mảng,
// khiến `{ "email": ["a@b.com"] }` lọt qua `isEmail()` và làm Prisma lỗi 500.
const emailRule = () =>
  body('email')
    .not()
    .isArray()
    .withMessage('Email không hợp lệ')
    .bail()
    .isEmail()
    .normalizeEmail();

// Bắt buộc giá trị là chuỗi trước khi kiểm tra rỗng để tránh object/mảng làm crash bcrypt hoặc hàm hash (500).
const textRule = (field: string) =>
  body(field)
    .isString()
    .withMessage('Dữ liệu không hợp lệ')
    .bail()
    .notEmpty();

// Giới hạn độ dài mật khẩu nhằm tránh bị kẻ tấn công gửi chuỗi quá lớn để đốt CPU khi hash
const PASSWORD_MAX = 128;

// Kiểm tra độ mạnh và kiểu dữ liệu hợp lệ cho mật khẩu mới
const newPasswordRule = (field: string) =>
  body(field)
    .isString()
    .withMessage('Mật khẩu không hợp lệ')
    .bail()
    .isLength({ min: 8 })
    .withMessage('Mật khẩu phải ít nhất 8 ký tự')
    .isLength({ max: PASSWORD_MAX })
    .withMessage(`Mật khẩu tối đa ${PASSWORD_MAX} ký tự`)
    .matches(/[A-Z]/)
    .withMessage('Mật khẩu phải chứa ít nhất một chữ hoa')
    .matches(/[a-z]/)
    .withMessage('Mật khẩu phải chứa ít nhất một chữ thường')
    .matches(/[0-9]/)
    .withMessage('Mật khẩu phải chứa ít nhất một chữ số')
    .matches(/[!@#$%^&*(),.?":{}|<>]/)
    .withMessage('Mật khẩu phải chứa ít nhất một ký tự đặc biệt');

// Đăng ký tài khoản mới
router.post(
  '/register',
  authLimiter,
  [
    emailRule(),
    newPasswordRule('password'),
    body('confirmPassword')
      .custom((val, { req }) => val === req.body.password)
      .withMessage('Xác nhận mật khẩu không khớp'),
    body('fullName')
      .optional()
      .isString()
      .withMessage('Họ tên không hợp lệ')
      .bail()
      .trim()
      .isLength({ min: 1, max: 100 })
      .withMessage('Họ tên từ 1 đến 100 ký tự'),
    validate,
  ],
  ctrl.register
);

// Đăng nhập bằng email và mật khẩu (áp dụng cả rate limit theo IP lẫn theo email)
router.post(
  '/login',
  authLimiter,
  [emailRule(), textRule('password'), validate],
  loginEmailLimiter,
  ctrl.login
);

// Cấp lại cặp token mới từ refresh token hợp lệ
router.post(
  '/refresh',
  [textRule('refreshToken'), validate],
  ctrl.refresh
);

// Không đặt sau `authenticate`: access token chỉ sống 15 phút, mà người dùng vẫn phải đăng
// xuất được sau khi nó hết hạn. Thiếu refreshToken cũng không coi là lỗi — client đã xoá
// token phía nó rồi, gọi lại lần nữa vẫn phải thành công.
router.post('/logout', ctrl.logout);

// Lấy thông tin tài khoản đang đăng nhập
router.get('/me', authenticate, ctrl.me);

// Gửi email yêu cầu đặt lại mật khẩu
router.post(
  '/request-password-reset',
  authLimiter,
  [emailRule(), validate],
  resetEmailLimiter,
  ctrl.requestPasswordReset
);

// Xác nhận đặt lại mật khẩu mới.
// Vẫn áp dụng authLimiter như login: dù token đủ dài khó đoán, endpoint hash mật khẩu không giới hạn
// vẫn có thể bị lợi dụng để gây quá tải CPU cho server.
router.post(
  '/reset-password',
  authLimiter,
  [
    emailRule(),
    textRule('token'),
    newPasswordRule('newPassword'),
    validate,
  ],
  ctrl.resetPassword
);

export default router;

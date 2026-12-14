import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ipBucket } from '../middlewares/rateLimitKeys';
import ApiError from '../utils/ApiError';
import { body } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import * as ctrl from '../controllers/auth.controller';

const router = Router();

// Password guessing brake: 10 attempts per 15 minutes per visitor IP on every endpoint that takes
// a password or triggers an email. The global limiter (100 / 15 min) is far too loose for this and
// gives a logged-out attacker no user bucket to exhaust. The key is the visitor's real IP even
// when the request is relayed by our Next.js BFF (clientIp); the internal secret on its own buys
// no exemption here. Answers in the standard { data, meta, error } envelope via ApiError.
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

// Second brake, per account: the one above counts an IP, and an attacker with many addresses never
// reaches it. Runs after validation, so the key is the normalised email. The same answer for a known
// and an unknown address. Only failed sign-ins count; the number is high enough that a stranger
// cannot easily lock an owner out by typing wrong passwords.
const perEmail = (limit: number, windowMs: number, skipSuccessfulRequests: boolean, message: string) => rateLimit({
  windowMs,
  limit,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests,
  keyGenerator: (req) => `email:${req.body.email}`,
  handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', message)),
});
const loginEmailLimiter = perEmail(50, 15 * 60 * 1000, true, 'Tài khoản này bị thử sai quá nhiều lần. Vui lòng thử lại sau 15 phút.');
const resetEmailLimiter = perEmail(5, 60 * 60 * 1000, false, 'Bạn đã yêu cầu nhiều lần. Kiểm tra hộp thư, hoặc thử lại sau một giờ.');

// express-validator applies standard validators to EACH element when the value is an array, so
// `{ "email": ["a@b.com"] }` passed isEmail and reached Prisma as an array → 500. Rejecting arrays
// explicitly keeps every email field a single string.
const emailRule = () => body('email').not().isArray().withMessage('Email không hợp lệ').bail().isEmail().normalizeEmail();

// The same trap applies to every other field: an object or array passes notEmpty() and then crashes
// bcrypt or the token hash with a 500. So each one must be a string before anything else is checked.
const textRule = (field: string) => body(field).isString().withMessage('Dữ liệu không hợp lệ').bail().notEmpty();
const PASSWORD_MAX = 128; // hashing a huge "password" is free work for an attacker
const newPasswordRule = (field: string) =>
  body(field)
    .isString().withMessage('Mật khẩu không hợp lệ').bail()
    .isLength({ min: 8 }).withMessage('Mật khẩu phải ít nhất 8 ký tự')
    .isLength({ max: PASSWORD_MAX }).withMessage(`Mật khẩu tối đa ${PASSWORD_MAX} ký tự`)
    .matches(/[A-Z]/).withMessage('Mật khẩu phải chứa ít nhất một chữ hoa')
    .matches(/[a-z]/).withMessage('Mật khẩu phải chứa ít nhất một chữ thường')
    .matches(/[0-9]/).withMessage('Mật khẩu phải chứa ít nhất một chữ số')
    .matches(/[!@#$%^&*(),.?":{}|<>]/).withMessage('Mật khẩu phải chứa ít nhất một ký tự đặc biệt');

router.post(
  '/register',
  authLimiter,
  [
    emailRule(),
    newPasswordRule('password'),
    body('confirmPassword').custom((val, { req }) => val === req.body.password).withMessage('Xác nhận mật khẩu không khớp'),
    body('fullName').optional().isString().withMessage('Họ tên không hợp lệ').bail().trim().isLength({ min: 1, max: 100 }).withMessage('Họ tên từ 1 đến 100 ký tự'),
    validate,
  ],
  ctrl.register
);

router.post(
  '/login',
  authLimiter,
  [emailRule(), textRule('password'), validate],
  loginEmailLimiter,
  ctrl.login
);

router.post(
  '/refresh',
  [textRule('refreshToken'), validate],
  ctrl.refresh
);

// Không đặt sau `authenticate`: access token chỉ sống 15 phút, mà người dùng vẫn phải đăng
// xuất được sau khi nó hết hạn. Thiếu refreshToken cũng không coi là lỗi — client đã xoá
// token phía nó rồi, gọi lại lần nữa vẫn phải thành công.
router.post('/logout', ctrl.logout);

router.get('/me', authenticate, ctrl.me);

router.post(
  '/request-password-reset',
  authLimiter,
  [emailRule(), validate],
  resetEmailLimiter,
  ctrl.requestPasswordReset
);

// Limited like login: the token is long enough not to be guessed, but an unlimited endpoint that
// hashes a password on every call is still an easy way to load the server.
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

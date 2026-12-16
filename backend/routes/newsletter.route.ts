// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Định tuyến API bản tin email: đăng ký nhận tin, quản lý người đăng ký và chiến dịch gửi mail.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { body, query } from 'express-validator';
import { ipBucket } from '../middlewares/rateLimitKeys';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import validate from '../middlewares/validate';
import ApiError from '../utils/ApiError';
import * as ctrl from '../controllers/newsletter.controller';
import * as campaignCtrl from '../controllers/newsletterCampaign.controller';
import { CAMPAIGN_LIMITS, SCHEDULE_MAX_DAYS } from '../constants/newsletter';

const router = Router();

// Tạo rate limiter theo IP thật của khách (BFF chuyển tiếp IP). Đăng ký nhận tin có gửi email nên
// giới hạn chặt nhất; xác nhận / huỷ đăng ký chủ yếu để chống dò token.
const limiter = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: ipBucket,
    handler: (_req, _res, next) => {
      next(
        new ApiError(
          429,
          'RATE_LIMITED',
          'Bạn thử quá nhiều lần. Vui lòng thử lại sau 15 phút.'
        )
      );
    },
  });

// Chỉ trim và chuyển chữ thường, không dùng normalizeEmail() vì hàm đó bỏ dấu chấm và "+tag" của
// Gmail trong khi người dùng mong nhận email đúng địa chỉ họ đã nhập.
const emailRule = body('email')
  .not()
  .isArray()
  .withMessage('Email không hợp lệ')
  .bail()
  .isString()
  .withMessage('Email không hợp lệ')
  .bail()
  .trim()
  .toLowerCase()
  .isLength({ max: 254 })
  .withMessage('Email không hợp lệ')
  .bail()
  .isEmail()
  .withMessage('Email không hợp lệ');

// Rule bắt buộc xác nhận đồng ý nhận email.
const consentRule = body('consent')
  .custom((v) => v === true)
  .withMessage('Cần đồng ý nhận email');

// Rule kiểm tra token xác nhận hoặc huỷ đăng ký.
const tokenRule = body('token')
  .isString()
  .withMessage('Link không hợp lệ')
  .bail()
  .isLength({ min: 1, max: 200 })
  .withMessage('Link không hợp lệ');

// Các endpoint công khai cho người đăng ký bản tin.
router.post('/subscribe', limiter(5), [emailRule, consentRule, validate], ctrl.subscribe);
router.post('/confirm', limiter(10), [tokenRule, validate], ctrl.confirm);
router.post('/unsubscribe', limiter(10), [tokenRule, validate], ctrl.unsubscribe);

// Quản lý danh sách người đăng ký (chỉ admin).
router.use('/subscribers', authenticate, requireRole('admin'));

router.get(
  '/subscribers',
  [
    query('status')
      .optional({ values: 'falsy' })
      .isIn(['PENDING', 'CONFIRMED', 'UNSUBSCRIBED'])
      .withMessage('Trạng thái không hợp lệ'),
    query('q')
      .optional({ values: 'falsy' })
      .isString()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage('Từ khoá 2–100 ký tự'),
    validate,
  ],
  ctrl.list,
);
router.get('/subscribers/export', ctrl.exportCsv);
router.delete('/subscribers/:id', ctrl.remove);

// ---- Chiến dịch gửi email (spec 2026-11-10, ADR-025) --------------------------------------
// Nhà cung cấp email POST trực tiếp từ server của họ (RFC 8058 one-click): hạn mức thoáng hơn
// trang thường, và token 256-bit đã đủ để chống đoán.
router.post(
  '/one-click',
  limiter(100),
  [
    query('token')
      .isString()
      .withMessage('Link không hợp lệ')
      .bail()
      .isLength({ min: 1, max: 200 })
      .withMessage('Link không hợp lệ'),
    validate,
  ],
  campaignCtrl.oneClick
);

const CAMPAIGN_STATUSES = ['DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED'];
const MINUTE = 60_000;
// Thời điểm hẹn gửi gõ từ vài phút trước (lúc đang mở form) vẫn được chấp nhận như "gửi ngay".
const SCHEDULE_PAST_GRACE_MINUTES = 5;

// Dùng hàm factory thay vì chuỗi dùng chung vì gọi .optional() trên chuỗi chung sẽ đổi mọi route.
const subjectRule = () =>
  body('subject')
    .isString()
    .withMessage('Nhập tiêu đề email')
    .bail()
    .trim()
    .notEmpty()
    .withMessage('Nhập tiêu đề email')
    .isLength({ max: CAMPAIGN_LIMITS.subject })
    .withMessage(`Tiêu đề tối đa ${CAMPAIGN_LIMITS.subject} ký tự`);

// Rule kiểm tra nội dung chiến dịch.
const contentRule = () =>
  body('content')
    .isString()
    .withMessage('Nhập nội dung')
    .bail()
    .notEmpty()
    .withMessage('Nhập nội dung')
    .isLength({ max: CAMPAIGN_LIMITS.content })
    .withMessage(`Nội dung tối đa ${CAMPAIGN_LIMITS.content.toLocaleString('vi-VN')} ký tự`);

// Các rule kiểm tra trường bổ sung của chiến dịch (preheader, gắn nhãn quảng cáo, mục nổi bật).
const campaignFieldRules = () => [
  body('preheader')
    .optional({ values: 'null' })
    .isString()
    .withMessage('Dòng xem trước không hợp lệ')
    .bail()
    .isLength({ max: CAMPAIGN_LIMITS.preheader })
    .withMessage(`Dòng xem trước tối đa ${CAMPAIGN_LIMITS.preheader} ký tự`),
  body('isAdvertising')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('Giá trị không hợp lệ'),
  body('featured')
    .optional()
    .isArray({ max: CAMPAIGN_LIMITS.featured })
    .withMessage(`Chọn tối đa ${CAMPAIGN_LIMITS.featured} bài viết / sản phẩm`)
    .bail()
    .custom(
      (items: { type?: unknown; id?: unknown }[]) =>
        new Set(items.map((f) => `${String(f?.type)}:${String(f?.id)}`)).size === items.length
    )
    .withMessage('Có bài viết / sản phẩm bị chọn trùng'),
  body('featured.*.type').isIn(['post', 'product']).withMessage('Loại không hợp lệ'),
  body('featured.*.id')
    .isString()
    .withMessage('Mã không hợp lệ')
    .bail()
    .isLength({ min: 1, max: 64 })
    .withMessage('Mã không hợp lệ'),
];

// Rule kiểm tra thời gian hẹn gửi chiến dịch (nằm trong khoảng cho phép tính từ hiện tại).
const scheduledAtRule = () =>
  body('scheduledAt')
    .optional({ values: 'falsy' })
    .isISO8601({ strict: true })
    .withMessage('Giờ gửi không hợp lệ')
    .bail()
    .custom((value: string) => {
      const at = new Date(value).getTime();
      const now = Date.now();
      if (at < now - SCHEDULE_PAST_GRACE_MINUTES * MINUTE) {
        throw new Error('Giờ gửi đã qua');
      }
      if (at > now + SCHEDULE_MAX_DAYS * 24 * 60 * MINUTE) {
        throw new Error(`Chỉ hẹn trong vòng ${SCHEDULE_MAX_DAYS} ngày`);
      }
      return true;
    });

// Các route quản lý chiến dịch bản tin (chỉ admin).
router.use('/campaigns', authenticate, requireRole('admin'));

router.get(
  '/campaigns',
  [
    query('status')
      .optional({ values: 'falsy' })
      .isIn(CAMPAIGN_STATUSES)
      .withMessage('Trạng thái không hợp lệ'),
    validate,
  ],
  campaignCtrl.list
);
router.post(
  '/campaigns',
  [subjectRule(), contentRule(), ...campaignFieldRules(), validate],
  campaignCtrl.create
);
router.get('/campaigns/:id', campaignCtrl.get);
router.patch(
  '/campaigns/:id',
  [subjectRule().optional(), contentRule().optional(), ...campaignFieldRules(), validate],
  campaignCtrl.update
);
router.delete('/campaigns/:id', campaignCtrl.remove);
router.post('/campaigns/:id/schedule', [scheduledAtRule(), validate], campaignCtrl.schedule);
router.post('/campaigns/:id/cancel', campaignCtrl.cancel);

// Mỗi lần gửi thử là một email thật tính vào hạn mức ngày của Brevo nên cần giới hạn tần suất.
router.post('/campaigns/:id/test', limiter(5), campaignCtrl.test);

export default router;

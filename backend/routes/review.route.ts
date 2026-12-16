// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Khai báo các route API đánh giá sản phẩm (spec 2026-11-10, ADR-027): khách hàng gửi/sửa
// đánh giá và tải ảnh, admin kiểm duyệt. Danh sách công khai ở GET /products/:slug/reviews.

import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { body, query } from 'express-validator';
import multer, { MulterError } from 'multer';
import { cloudinary } from '../config/env';
import {
  REVIEW_IMAGE_MAX_BYTES,
  REVIEW_IMAGE_UPLOADS_PER_HOUR,
  REVIEW_LIMITS,
} from '../constants/review';
import { reviewImagePrefix } from '../services/reviewImageCleanup.service';
import * as ctrl from '../controllers/review.controller';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import validate from '../middlewares/validate';
import ApiError from '../utils/ApiError';

const router = Router();

// Chỉ chấp nhận ảnh nằm trên đúng tài khoản Cloudinary của shop (trả về từ POST /reviews/images),
// tránh link ngoài có thể theo dõi người đọc hoặc bị đổi nội dung sau khi duyệt.
const ownReviewPhoto = (url: unknown) => {
  const base = `https://res.cloudinary.com/${cloudinary.cloudName}/image/upload/`;
  if (
    typeof url !== 'string' ||
    url.length > 500 ||
    !cloudinary.cloudName ||
    !url.startsWith(base)
  ) {
    return false;
  }

  // Đường dẫn phải khớp đúng định dạng lúc upload (version + thư mục reviews + tên file),
  // chặn chèn tham số transformation ở giữa (như ".../upload/w_5000/v1/...") gây tốn chi phí shop.
  const file = /^v\d+\/(.+)$/.exec(url.slice(base.length))?.[1];
  return !!file?.startsWith(reviewImagePrefix()) &&
    /^[\w-]+\.(?:jpe?g|png|webp)$/i.test(file.slice(reviewImagePrefix().length));
};

// Dùng factory function thay vì chia sẻ trực tiếp chain vì gọi .optional() trên chain dùng chung
// sẽ làm thay đổi rule của tất cả các route khác.
const ratingRule = () =>
  body('rating')
    .custom((v) => Number.isInteger(v) && v >= 1 && v <= 5)
    .withMessage('Chọn từ 1 đến 5 sao');

const contentRule = () =>
  body('content')
    .isString()
    .withMessage('Nhập nội dung đánh giá')
    .bail()
    .trim()
    .isLength({ min: REVIEW_LIMITS.contentMin, max: REVIEW_LIMITS.contentMax })
    .withMessage(`Viết từ ${REVIEW_LIMITS.contentMin} đến ${REVIEW_LIMITS.contentMax} ký tự`);

const imageRules = () => [
  body('images')
    .optional()
    .isArray({ max: REVIEW_LIMITS.images })
    .withMessage(`Tối đa ${REVIEW_LIMITS.images} ảnh`),
  body('images.*').custom(ownReviewPhoto).withMessage('Ảnh không hợp lệ, hãy tải ảnh lên lại'),
];

// Giới hạn tải ảnh theo từng tài khoản (route nằm sau authenticate): 10 ảnh/giờ cho một đánh giá.
const imageLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: REVIEW_IMAGE_UPLOADS_PER_HOUR,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `review-image:${req.user?.id ?? 'anonymous'}`,
  handler: (_req, _res, next) =>
    next(
      new ApiError(
        429,
        'RATE_LIMITED',
        'Bạn tải ảnh quá nhiều. Vui lòng thử lại sau 1 giờ.',
      ),
    ),
});

// Middleware multer lưu tạm ảnh đánh giá trên RAM, giới hạn dung lượng và định dạng cho phép.
const reviewImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: REVIEW_IMAGE_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) =>
    (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
      ? cb(null, true)
      : cb(new ApiError(422, 'INVALID_FILE_TYPE', 'Chỉ nhận ảnh JPG, PNG hoặc WebP'))),
}).single('image');

// Bọc multer để báo đúng giới hạn 5MB cho khách (error handler dùng chung báo theo mức 15MB của admin).
function singleReviewImage(req: Request, res: Response, next: NextFunction) {
  reviewImage(req, res, (err: unknown) => {
    if (err instanceof MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return next(new ApiError(413, 'FILE_TOO_LARGE', 'Ảnh quá lớn, tối đa 5MB'));
    }
    next(err);
  });
}

// ---- Nhóm route quản trị (khai báo trước để /admin/... không bị đọc nhầm thành :id) -----------
router.use('/admin', authenticate, requireRole('admin'));

router.get(
  '/admin',
  [
    query('status')
      .optional({ values: 'falsy' })
      .isIn(['PENDING', 'APPROVED', 'HIDDEN'])
      .withMessage('Trạng thái không hợp lệ'),
    query('rating')
      .optional({ values: 'falsy' })
      .isInt({ min: 1, max: 5 })
      .withMessage('Số sao không hợp lệ'),
    validate,
  ],
  ctrl.adminList,
);

router.get('/admin/pending-count', ctrl.pendingCount);

// updatedAt là mốc phiên bản mà admin đã xem; nếu đánh giá đã đổi sẽ trả 409 REVIEW_CHANGED.
const seenRule = () => [
  body('updatedAt').optional().isISO8601({ strict: true }).withMessage('Thời điểm không hợp lệ'),
  validate,
];

router.post('/admin/:id/approve', seenRule(), ctrl.approve);
router.post('/admin/:id/hide', seenRule(), ctrl.hide);

router.patch(
  '/admin/:id/reply',
  [
    body('reply')
      .optional({ values: 'null' })
      .isString()
      .withMessage('Câu trả lời không hợp lệ')
      .bail()
      .isLength({ max: REVIEW_LIMITS.reply })
      .withMessage(`Tối đa ${REVIEW_LIMITS.reply} ký tự`),
    validate,
  ],
  ctrl.reply,
);

// ---- Nhóm route khách hàng --------------------------------------------------------------------
router.get('/mine', authenticate, ctrl.mine);

router.get(
  '/eligibility',
  authenticate,
  [
    query('productId').isString().isLength({ min: 1, max: 64 }).withMessage('Thiếu sản phẩm'),
    validate,
  ],
  ctrl.eligibility,
);

router.post('/images', authenticate, imageLimiter, singleReviewImage, ctrl.uploadImage);

router.post(
  '/',
  authenticate,
  [
    body('productId').isString().withMessage('Thiếu sản phẩm').bail().isLength({ min: 1, max: 64 }),
    ratingRule(),
    contentRule(),
    ...imageRules(),
    validate,
  ],
  ctrl.create,
);

router.patch(
  '/:id',
  authenticate,
  [ratingRule().optional(), contentRule().optional(), ...imageRules(), validate],
  ctrl.update,
);

export default router;

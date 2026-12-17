// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 5/6] Xem: docs/REBUILD_INDEX.md
// Định tuyến API đơn hàng: đặt đơn, xem đơn của khách và xử lý đơn phía admin.
import { Router } from 'express';
import { body, header, query } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import resolveBrand from '../middlewares/resolveBrand';
import * as ctrl from '../controllers/order.controller';
import rateLimit from 'express-rate-limit';
import { PAYMENT_METHOD, ORDER_STATUS } from '../constants/order';
import { ORDER_CREATE_LIMIT_PER_HOUR } from '../constants/rateLimit';
import ApiError from '../utils/ApiError';

const router = Router();

// Mọi endpoint đơn hàng đều cần đăng nhập và xác định thương hiệu; các route admin sẽ thêm bước
// kiểm tra quyền. Phải khai báo các route /admin trước /:code để từ "admin" không bị khớp thành mã đơn.
router.use(authenticate, resolveBrand);

// Đơn chuyển khoản giữ tồn kho trong 1 ngày dù chưa thanh toán, nên giới hạn số đơn mỗi giờ theo
// từng tài khoản (chạy sau authenticate). Các lần đặt bị lỗi (như hết hàng) không tính vào hạn mức.
const orderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: ORDER_CREATE_LIMIT_PER_HOUR,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req) => `order:${req.user?.id ?? 'anonymous'}`,
  handler: (_req, _res, next) =>
    next(
      new ApiError(
        429,
        'RATE_LIMITED',
        'Bạn đã đặt quá nhiều đơn trong một giờ. Vui lòng thử lại sau hoặc liên hệ shop.'
      )
    ),
});

// Kiểm tra isString() trước: nếu gửi object thì notEmpty() vẫn qua và bị lưu nguyên vào đơn hàng.
const addressRule = (field: string, missing: string, max: number) =>
  body(`shippingAddress.${field}`)
    .isString()
    .withMessage(missing)
    .bail()
    .trim()
    .notEmpty()
    .withMessage(missing)
    .bail()
    .isLength({ max })
    .withMessage(`Tối đa ${max} ký tự`);

// ---- [Giai đoạn 5 — Bước 5.1] Khách đặt hàng (Checkout COD / Chuyển khoản + Idempotency-Key) ----
// Validate từng trường địa chỉ giao hàng thay vì nhận object tự do, vì địa chỉ sẽ được lưu cố định
// vào đơn hàng và không thể tự sửa lại; thiếu số điện thoại sẽ không thể giao hàng.
router.post(
  '/',
  orderLimiter,
  [
    // Kiểm tra isString() trước: isIn chấp nhận cả mảng nếu mọi phần tử đều hợp lệ.
    body('paymentMethod')
      .isString()
      .bail()
      .isIn([PAYMENT_METHOD.BANK_TRANSFER, PAYMENT_METHOD.COD]),
    addressRule('fullName', 'Thiếu họ tên người nhận', 100),
    addressRule('phone', 'Thiếu số điện thoại', 30),
    addressRule('addressLine', 'Thiếu địa chỉ', 300),
    addressRule('city', 'Thiếu tỉnh/thành phố', 100),
    body('note')
      .optional({ nullable: true })
      .isString()
      .withMessage('Ghi chú không hợp lệ')
      .bail()
      .isLength({ max: 500 })
      .withMessage('Ghi chú tối đa 500 ký tự'),
    // Tuỳ chọn: mỗi lần thanh toán client tạo 1 khoá khi mở trang checkout để chống tạo trùng đơn;
    // giới hạn độ dài để client không lưu chuỗi tuỳ ý vào cột đánh chỉ mục.
    header('Idempotency-Key')
      .optional()
      .isLength({ min: 8, max: 100 })
      .matches(/^[A-Za-z0-9_-]+$/)
      .withMessage('Idempotency-Key không hợp lệ'),
    validate,
  ],
  ctrl.createOrder
);

// ---- [Giai đoạn 5 — Bước 5.2] Khách xem danh sách đơn hàng của chính mình ----
// Lấy danh sách đơn hàng của tài khoản hiện tại.
router.get('/', ctrl.listMyOrders);

// ---- [Giai đoạn 5 — Bước 5.3] Quản trị viên xử lý đơn hàng (phải đứng trước /:code) ----
// Danh sách đơn của admin: hỗ trợ tìm theo ?q= (mã đơn, SĐT, tên/email tài khoản), dài 2–50 ký tự.
router.get(
  '/admin/list',
  requireRole('admin'),
  [
    query('q')
      .optional()
      .custom((v) => typeof v === 'string' && v.trim().length >= 2 && v.trim().length <= 50)
      .withMessage('Từ khoá tìm đơn phải có từ 2 đến 50 ký tự'),
    validate,
  ],
  ctrl.adminList,
);
router.patch('/admin/:id/confirm-payment', requireRole('admin'), ctrl.confirmPayment);
router.patch('/admin/:id/cancel', requireRole('admin'), ctrl.cancelOrder);
router.patch('/admin/:id/refunded', requireRole('admin'), ctrl.markRefunded);

// Chỉ cập nhật bước giao nhận: xác nhận thanh toán và huỷ đơn có endpoint riêng vì làm thay đổi
// tồn kho, còn endpoint này không đụng tồn kho nên chỉ nhận hai trạng thái giao hàng.
router.patch(
  '/admin/:id/status',
  requireRole('admin'),
  [
    body('status')
      .isString()
      .isIn([ORDER_STATUS.PROCESSING, ORDER_STATUS.COMPLETED])
      .withMessage('Chỉ chuyển được sang PROCESSING hoặc COMPLETED'),
    validate,
  ],
  ctrl.updateFulfilmentStatus
);

// ---- [Giai đoạn 5 — Bước 5.2] Khách xem chi tiết 1 đơn theo mã (chống IDOR) ----
// Xem chi tiết một đơn hàng của tài khoản hiện tại theo mã đơn.
router.get('/:code', ctrl.getMyOrder);

export default router;

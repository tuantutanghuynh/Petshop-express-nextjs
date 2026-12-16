// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 4/6] Xem: docs/REBUILD_INDEX.md
// Định tuyến API giỏ hàng của người dùng: xem, thêm, cập nhật và xoá sản phẩm.
import { Router } from 'express';
import { body } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import resolveBrand from '../middlewares/resolveBrand';
import * as ctrl from '../controllers/cart.controller';

const router = Router();

// Mọi endpoint giỏ hàng đều cần người dùng đăng nhập và xác định thương hiệu,
// nên gắn chung hai middleware cho toàn bộ router thay vì lặp lại ở từng route.
router.use(authenticate, resolveBrand);

// Lấy giỏ hàng hiện tại của người dùng.
router.get('/', ctrl.getCart);

// Giới hạn tối đa 99 sản phẩm mỗi dòng để tránh gõ nhầm hoặc script gửi số lượng quá lớn
// làm phép nhân `price * quantity` tràn kiểu Int lúc thanh toán.
router.post(
  '/items',
  [
    body('variantId').notEmpty(),
    body('quantity').optional().isInt({ min: 1, max: 99 }),
    validate,
  ],
  ctrl.addItem
);

// Cập nhật số lượng của một dòng sản phẩm trong giỏ.
router.patch(
  '/items/:id',
  [
    body('quantity').isInt({ min: 1, max: 99 }),
    validate,
  ],
  ctrl.updateItem
);

// Xoá một dòng sản phẩm khỏi giỏ hàng.
router.delete('/items/:id', ctrl.removeItem);

export default router;

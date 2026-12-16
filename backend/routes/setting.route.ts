// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 1/3] Xem: docs/REBUILD_INDEX.md
// Khai báo các route API đọc công khai và cập nhật cấu hình cửa hàng.

import { Router } from 'express';
import { query } from 'express-validator';
import * as ctrl from '../controllers/setting.controller';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import validate from '../middlewares/validate';

const router = Router();

// Bất kỳ ai cũng có thể đọc cấu hình để hiển thị lên storefront.
// Kiểm tra keys là chuỗi đơn vì ?keys=a&keys=b vào Express sẽ thành mảng và làm lỗi .split(',').
router.get(
  '/',
  [
    query('keys')
      .optional()
      .custom((v) => typeof v === 'string')
      .withMessage('Danh sách khoá không hợp lệ'),
    validate,
  ],
  ctrl.getSettings,
);

// Chỉ admin mới được phép cập nhật cấu hình cửa hàng.
router.patch('/', authenticate, requireRole('admin'), ctrl.updateSettings);

export default router;

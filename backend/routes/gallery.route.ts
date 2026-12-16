// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 3/3] Xem: docs/REBUILD_INDEX.md
// Định tuyến API thư viện ảnh: xem công khai và quản trị thêm/sửa/xoá ảnh của admin.
import { Router } from 'express';
import { body } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import { isImageUrl } from '../utils/imageUrl';
import * as ctrl from '../controllers/gallery.controller';

const router = Router();

// Giới hạn đồng bộ với form admin (lib/adminGallery.ts). Bắt buộc có altText để hỗ trợ trình đọc
// màn hình và công cụ tìm kiếm ảnh. Dùng hàm factory để mỗi route nhận chuỗi validate riêng.
const photoRules = () => [
  body('imageUrl')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('Chọn ảnh')
    .isLength({ max: 500 })
    .withMessage('Link ảnh quá dài')
    .bail()
    .custom(isImageUrl)
    .withMessage('Link ảnh phải bắt đầu bằng https://'),
  body('altText')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('Nhập mô tả ảnh')
    .isLength({ max: 200 })
    .withMessage('Mô tả ảnh tối đa 200 ký tự'),
  body('title')
    .optional({ values: 'null' })
    .isString()
    .trim()
    .isLength({ max: 120 })
    .withMessage('Tiêu đề tối đa 120 ký tự'),
];

// Lấy danh sách ảnh công khai.
router.get('/', ctrl.list);

// Admin thêm ảnh mới vào thư viện.
router.post(
  '/',
  authenticate,
  requireRole('admin'),
  [...photoRules(), validate],
  ctrl.create
);

// Xem chi tiết một ảnh theo id.
router.get('/:id', ctrl.getById);

// Admin cập nhật thông tin ảnh theo id.
router.put(
  '/:id',
  authenticate,
  requireRole('admin'),
  [...photoRules(), validate],
  ctrl.update
);

// Admin xoá ảnh theo id.
router.delete('/:id', authenticate, requireRole('admin'), ctrl.remove);

export default router;

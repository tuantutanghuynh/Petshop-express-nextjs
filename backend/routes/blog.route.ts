// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 2/3] Xem: docs/REBUILD_INDEX.md
// Định tuyến API cho blog: xem bài viết công khai và quản trị bài viết của admin.
import { Router } from 'express';
import { body } from 'express-validator';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import { isImageUrl } from '../utils/imageUrl';
import * as ctrl from '../controllers/blog.controller';

const router = Router();

// Các route đọc bài viết; khai báo route /admin trước /:slug để tránh nhầm "admin" là slug.
router.get('/', ctrl.list);
router.get('/admin/list', authenticate, requireRole('admin'), ctrl.adminList);
router.get('/admin/:id', authenticate, requireRole('admin'), ctrl.adminGetById);
router.get('/:slug', ctrl.getBySlug);

// Ngày hẹn xuất bản phải là ngày lịch có thật (`strict: true`); nếu không, chuỗi như
// `2026-02-30` sẽ tự nhảy sang 2/3 hoặc tạo ra Invalid Date gây lỗi khi ghi DB.
const publishedAtRule = body('publishedAt')
  .optional({ values: 'falsy' })
  .isISO8601({ strict: true })
  .withMessage('Ngày xuất bản không hợp lệ');

// Giới hạn độ dài đồng bộ với form admin (lib/adminPosts.ts).
// Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang đơn; trường tuỳ chọn chấp nhận null.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Tạo rule kiểm tra chuỗi tuỳ chọn (cho phép null) với độ dài tối đa.
const optionalText = (field: string, max: number, label: string) =>
  body(field)
    .optional({ values: 'null' })
    .isString()
    .isLength({ max })
    .withMessage(`${label} tối đa ${max} ký tự`);

// Dùng hàm factory thay vì chuỗi dùng chung để tránh gọi .optional() làm đổi rule của route khác.
const lengthRules = () => [
  optionalText('excerpt', 500, 'Tóm tắt'),
  optionalText('seoTitle', 70, 'SEO title'),
  optionalText('seoDescription', 160, 'SEO description'),
  optionalText('coverImageUrl', 500, 'Link ảnh bìa')
    .bail()
    .custom((v) => v === '' || isImageUrl(v))
    .withMessage('Link ảnh bìa phải bắt đầu bằng https://'),
  body('categoryId').optional({ values: 'null' }).isString(),
];

// Rule kiểm tra tiêu đề bài viết.
const titleRule = () =>
  body('title')
    .trim()
    .notEmpty()
    .withMessage('Nhập tiêu đề')
    .isLength({ max: 200 })
    .withMessage('Tiêu đề tối đa 200 ký tự');

// Rule kiểm tra đường dẫn (slug) bài viết.
const slugRule = () =>
  body('slug')
    .trim()
    .notEmpty()
    .withMessage('Nhập đường dẫn')
    .isLength({ max: 200 })
    .withMessage('Đường dẫn tối đa 200 ký tự')
    .matches(SLUG_PATTERN)
    .withMessage('Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang');

// Admin tạo mới bài viết.
router.post(
  '/',
  authenticate,
  requireRole('admin'),
  [
    titleRule(),
    slugRule(),
    body('content').notEmpty(),
    body('status').optional().isIn(['draft', 'published']),
    publishedAtRule,
    ...lengthRules(),
    validate,
  ],
  ctrl.create
);

// Admin cập nhật bài viết (các trường đều tuỳ chọn).
router.patch(
  '/:id',
  authenticate,
  requireRole('admin'),
  [
    titleRule().optional(),
    slugRule().optional(),
    body('content').optional().notEmpty(),
    body('status').optional().isIn(['draft', 'published']),
    publishedAtRule,
    ...lengthRules(),
    validate,
  ],
  ctrl.update
);

// Admin xoá bài viết theo id.
router.delete('/:id', authenticate, requireRole('admin'), ctrl.remove);

export default router;

// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Khai báo route API tải ảnh lên dành cho quản trị viên.

import { Router } from 'express';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import upload from '../middlewares/upload';
import * as ctrl from '../controllers/upload.controller';

const router = Router();

// Chỉ admin mới được phép tải ảnh lên qua endpoint này.
router.post(
  '/image',
  authenticate,
  requireRole('admin'),
  upload.single('image'),
  ctrl.uploadImage,
);

export default router;

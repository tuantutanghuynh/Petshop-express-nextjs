import { Router } from 'express';
import { query } from 'express-validator';
import * as ctrl from '../controllers/setting.controller';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import validate from '../middlewares/validate';

const router = Router();

// Bất kỳ ai cũng có thể đọc cấu hình (để hiển thị lên web)
// ?keys=a&keys=b reaches Express as an array, which crashed on .split(',').
router.get('/', [query('keys').optional().custom((v) => typeof v === 'string').withMessage('Danh sách khoá không hợp lệ'), validate], ctrl.getSettings);

// Chỉ Admin mới được phép sửa cấu hình
router.patch('/', authenticate, requireRole('admin'), ctrl.updateSettings);

export default router;

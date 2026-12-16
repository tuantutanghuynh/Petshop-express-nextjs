// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Cấu hình Multer cho endpoint tải ảnh đơn; chỉ tiếp nhận và kiểm tra hợp lệ file.
// Việc đẩy buffer lên Cloudinary được xử lý ở `controllers/upload.controller.js`.

import type { Request } from 'express';
import type { FileFilterCallback } from 'multer';
import multer from 'multer';
import ApiError from '../utils/ApiError';

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB — đủ rộng cho ảnh banner và ảnh sản phẩm

// Giữ file tải lên trên RAM (`req.file.buffer`) thay vì lưu xuống ổ đĩa cục bộ,
// vì file sẽ stream thẳng lên Cloudinary và ổ đĩa trên Render bị xoá sau mỗi lần deploy/restart.
const storage = multer.memoryStorage();

// Tạo middleware dùng dạng `upload.single('image')` trên route.
// Kiểm tra dung lượng và MIME type phía server (thuộc tính `accept` ở client rất dễ qua mặt)
// và trả về ApiError 422 đúng chuẩn thay vì lỗi thô của multer.
export const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      return cb(new ApiError(422, 'INVALID_FILE_TYPE', 'Chỉ chấp nhận jpeg/png/webp'));
    }

    cb(null, true);
  },
});

export default upload;

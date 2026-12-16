// [Giai đoạn 3 — Backend: Cây Danh mục, Brand Isolation & Upload Cloudinary | Bước 7/7] Xem: docs/REBUILD_INDEX.md
// Controller tải ảnh lên Cloudinary cho ảnh bìa blog, thư viện ảnh và các mục dùng chung.
// Ảnh được nhận từ middleware dưới dạng buffer trong RAM rồi stream thẳng lên Cloudinary,
// không ghi ra đĩa để tránh làm đầy bộ nhớ tạm (ephemeral storage) trên Render.

import type { Request, Response } from 'express';
import type { UploadApiErrorResponse, UploadApiResponse } from 'cloudinary';
import { v2 as cloudinary } from 'cloudinary';
import streamifier from 'streamifier';
import config from '../config/env';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { detectImageType } from '../utils/imageType';

// Khởi tạo cấu hình kết nối Cloudinary từ biến môi trường.
cloudinary.config({
  cloud_name: config.cloudinary.cloudName,
  api_key: config.cloudinary.apiKey,
  api_secret: config.cloudinary.apiSecret,
});

// Bọc `upload_stream` dạng callback của Cloudinary thành Promise để controller có thể `await`.
// Dữ liệu chảy trực tiếp từ `req.file.buffer` lên Cloudinary nên không nhân đôi bản sao trong RAM.
// - `allowed_formats`: để Cloudinary kiểm tra thêm một lớp sau bước đọc magic bytes ở backend.
// - `subfolder`: tách riêng ảnh khách hàng (như reviews) khỏi thư mục ảnh của cửa hàng.
// - `stripMetadata`: mã hóa lại ảnh bỏ EXIF (tránh lộ tọa độ GPS từ ảnh điện thoại khi hiển thị công khai).
export function uploadBufferToCloudinary(
  buffer: Buffer,
  { subfolder, stripMetadata }: { subfolder?: string; stripMetadata?: boolean } = {}
): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: [process.env.CLOUDINARY_FOLDER || 'miniecom-petshop', subfolder]
          .filter(Boolean)
          .join('/'),
        allowed_formats: ['jpg', 'png', 'webp'],
        // Phải áp dụng `angle: 'exif'` trước để xoay đúng chiều ảnh trước khi xóa metadata EXIF.
        ...(stripMetadata && {
          transformation: [{ angle: 'exif' }, { flags: 'force_strip', quality: 'auto:best' }],
        }),
      },
      (error: UploadApiErrorResponse | undefined, result: UploadApiResponse | undefined) => {
        if (error) {
          return reject(error);
        }
        resolve(result as UploadApiResponse);
      }
    );

    streamifier.createReadStream(buffer).pipe(uploadStream);
  });
}

// Nhận file ảnh từ upload middleware, xác thực nội dung thực tế, đẩy lên Cloudinary và trả về URL HTTPS.
// Chỉ trả về duy nhất trường `url` thay vì toàn bộ metadata của Cloudinary để giữ response gọn nhẹ.
export const uploadImage = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw new ApiError(422, 'FILE_REQUIRED', 'Thiếu file ảnh');
  }

  // MIME type mà multer kiểm tra chỉ dựa trên khai báo của trình duyệt; cần kiểm tra magic bytes của file.
  if (!detectImageType(req.file.buffer)) {
    throw new ApiError(422, 'INVALID_FILE_TYPE', 'Chỉ chấp nhận jpeg/png/webp');
  }

  const result = await uploadBufferToCloudinary(req.file.buffer);
  sendSuccess(res, { url: result.secure_url }, null, 201);
});

export default { uploadImage };

'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Tiện ích upload ảnh cho trang quản trị (POST /uploads/image → Cloudinary), dùng chung cho mọi trường ảnh.
// Ảnh được nén trước khi gửi vì đi qua Next.js relay có giới hạn body khoảng 4.5MB trên Vercel (ADR-029).

import { authFetch } from './adminAuth';
import { ADMIN_UPLOAD_MAX_BYTES } from './bff/adminPaths';
import { shrinkImage } from './imageShrink';
import type { ApiEnvelope, UploadResult } from './types';

// Thu nhỏ ảnh về ngưỡng cho phép rồi upload; từ chối sớm kèm thông báo rõ ràng nếu ảnh vẫn quá lớn
export async function uploadAdminImage(file: File): Promise<ApiEnvelope<UploadResult | null>> {
  const prepared = await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES);

  // Chặn ngay ở phía trình duyệt nếu sau khi nén ảnh vẫn vượt giới hạn relay
  if (prepared.size > ADMIN_UPLOAD_MAX_BYTES) {
    return {
      data: null,
      meta: null,
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'Ảnh quá lớn (tối đa 4MB sau khi thu nhỏ). Hãy chọn ảnh khác.',
        details: null,
      },
    };
  }

  const body = new FormData();
  body.append('image', prepared, prepared.name);

  return authFetch<UploadResult>('/uploads/image', { method: 'POST', body });
}

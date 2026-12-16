// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route handler BFF tiếp nhận và chuyển tiếp ảnh đính kèm cho đánh giá sản phẩm dạng multipart.

import { proxy } from '../../../../lib/bff/session';
import { REVIEW_IMAGE_TYPES, REVIEW_LIMITS } from '../../../../lib/reviews';
import {
  badRequest,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

// Tải lên một ảnh đánh giá dưới dạng multipart, chỉ chuyển tiếp phần tệp ảnh.
// Kiểm tra trước loại file khai báo và dung lượng tại đây để loại sớm tệp không hợp lệ; backend sẽ kiểm tra nội dung byte thực tế.
export async function POST(request: Request) {
  // Chặn request khác origin để chống CSRF.
  const blocked = rejectCrossOrigin(request);
  if (blocked) {
    return blocked;
  }

  // Đọc dữ liệu multipart từ request; trả 400 nếu payload không đúng định dạng form-data.
  let incoming: FormData;
  try {
    incoming = await request.formData();
  } catch {
    return badRequest();
  }

  const file = incoming.get('image');
  if (!(file instanceof File)) {
    return badRequest();
  }

  // Kiểm tra định dạng ảnh khai báo (JPG, PNG, WebP) trước khi gửi sang backend.
  if (!(REVIEW_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return toResponse({
      status: 422,
      body: {
        data: null,
        meta: null,
        error: {
          code: 'INVALID_FILE_TYPE',
          message: 'Chỉ nhận ảnh JPG, PNG hoặc WebP',
          details: null,
        },
      },
    });
  }

  // Kiểm tra giới hạn dung lượng tệp ảnh trước khi chuyển tiếp.
  if (file.size > REVIEW_LIMITS.imageBytes) {
    return toResponse({
      status: 413,
      body: {
        data: null,
        meta: null,
        error: {
          code: 'FILE_TOO_LARGE',
          message: 'Ảnh quá lớn, tối đa 4MB',
          details: null,
        },
      },
    });
  }

  // Đóng gói lại chỉ riêng trường ảnh vào FormData mới rồi chuyển tiếp sang backend.
  const form = new FormData();
  form.append('image', file, file.name || 'review.jpg');

  return toResponse(
    await proxy(
      await sessionJar(),
      { path: '/reviews/images', method: 'POST', body: form },
      await requestContext(),
    ),
  );
}

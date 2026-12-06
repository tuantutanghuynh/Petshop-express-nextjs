'use client';

import { authFetch } from './adminAuth';
import { ADMIN_UPLOAD_MAX_BYTES } from './bff/adminPaths';
import { shrinkImage } from './imageShrink';
import type { ApiEnvelope, UploadResult } from './types';

// One admin image upload (POST /uploads/image → Cloudinary), shared by every admin image field.
// The photo is shrunk first because it travels through the Next relay, which cannot pass bodies
// over about 4.5MB on Vercel (ADR-029); a file still too big is refused here with a clear message
// instead of a failed request.
export async function uploadAdminImage(file: File): Promise<ApiEnvelope<UploadResult | null>> {
  const prepared = await shrinkImage(file, ADMIN_UPLOAD_MAX_BYTES);
  if (prepared.size > ADMIN_UPLOAD_MAX_BYTES) {
    return {
      data: null,
      meta: null,
      error: { code: 'FILE_TOO_LARGE', message: 'Ảnh quá lớn (tối đa 4MB sau khi thu nhỏ). Hãy chọn ảnh khác.', details: null },
    };
  }
  const body = new FormData();
  body.append('image', prepared, prepared.name);
  return authFetch<UploadResult>('/uploads/image', { method: 'POST', body });
}

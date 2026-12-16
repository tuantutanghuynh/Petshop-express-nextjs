'use client';

// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 4/4] Xem: docs/REBUILD_INDEX.md
// Trường chọn hoặc tải ảnh dùng chung trong các biểu mẫu cài đặt quản trị,
// hỗ trợ xem trước, tải ảnh lên Cloudinary, dán URL trực tiếp hoặc bỏ ảnh.

import Image from 'next/image';
import { useState, type ChangeEvent } from 'react';
import { uploadAdminImage } from '../../../lib/adminUpload';
import { imageSrc } from '../../../lib/storefront';

type Props = {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (url: string) => void;
};

// Cho phép tải ảnh (multer → Cloudinary, trả về URL https) kèm ảnh xem trước, dán URL hoặc xoá ảnh.
export function ImageField({ id, label, value, error, onChange }: Props) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const preview = imageSrc(value);

  // Xử lý khi quản trị viên chọn file ảnh từ máy để tải lên máy chủ.
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset giá trị input để người dùng có thể chọn lại chính tệp vừa chọn.
    e.target.value = '';
    if (!file) {
      return;
    }

    setUploading(true);
    setUploadError(null);
    const res = await uploadAdminImage(file);
    setUploading(false);

    if (res.error || !res.data?.url) {
      setUploadError(res.error?.message ?? 'Tải ảnh lên không thành công');
    } else {
      onChange(res.data.url);
    }
  }

  const message = error ?? uploadError ?? undefined;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-bold text-ink">
        {label}
      </label>

      <div className="flex items-start gap-3">
        {/* imageSrc() chỉ cho phép các host mà next/image hỗ trợ (Cloudinary, /uploads cũ). */}
        {preview ? (
          <Image
            src={preview}
            alt=""
            width={80}
            height={80}
            className="size-20 shrink-0 rounded-card object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid size-20 shrink-0 place-items-center rounded-card bg-surface-alt"
          >
            🖼
          </span>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <input
            id={id}
            name={id}
            type="url"
            inputMode="url"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="https://…"
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? `${id}-error` : undefined}
            className="min-h-11 w-full rounded-[var(--radius-sm)] border border-line px-3 text-base"
          />

          <div className="flex flex-wrap gap-2">
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line px-4 text-sm font-bold">
              {uploading ? 'Đang tải…' : 'Tải ảnh lên'}
              <input
                type="file"
                accept="image/*"
                onChange={onFile}
                disabled={uploading}
                className="sr-only"
              />
            </label>
            {value && (
              <button
                type="button"
                onClick={() => onChange('')}
                className="min-h-11 px-3 text-sm font-bold text-pink-ink underline"
              >
                Bỏ ảnh
              </button>
            )}
          </div>
        </div>
      </div>

      {message && (
        <p id={`${id}-error`} className="text-sm text-pink-ink">
          {message}
        </p>
      )}
    </div>
  );
}

'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Các bảng nhập liệu inline (chèn link và tải ảnh lên) hiển thị ngay dưới thanh công cụ soạn thảo.

import type { Editor } from '@tiptap/react';
import {
  useId,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { uploadAdminImage } from '../../../lib/adminUpload';
import { markdownImage, safeLinkHref } from '../../../lib/richText';

// Các bảng inline đặt dưới thanh công cụ dùng thẻ <div> thay vì <form> vì trình soạn thảo đã nằm
// bên trong form bài viết/sản phẩm và HTML không cho phép lồng <form>. Nhấn Enter trong ô nhập
// sẽ thực thi hành động chính.
const INPUT =
  'min-h-11 w-full min-w-0 rounded-[var(--radius-sm)] border border-line bg-surface px-3 text-base text-ink';
const PRIMARY =
  'min-h-11 rounded-full bg-brand-ink px-5 font-bold text-white disabled:opacity-60';
const SECONDARY = 'min-h-11 rounded-full border border-line px-5 font-bold text-ink';

// Khung chung cho các bảng nhập inline kèm vùng hiển thị thông báo lỗi.
function Panel({
  title,
  error,
  children,
}: {
  title: string;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={title}
      className="flex flex-col gap-2 border-t border-line bg-surface-alt p-3"
    >
      {children}
      {error && (
        <p role="alert" className="text-sm text-pink-ink">
          {error}
        </p>
      )}
    </div>
  );
}

// Chặn hành vi submit form cha khi nhấn Enter trong ô nhập và gọi hàm xử lý riêng.
const onEnter = (run: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    run();
  }
};

// Bảng chèn, cập nhật hoặc gỡ liên kết cho đoạn văn bản đang chọn trong trình soạn thảo.
export function LinkPanel({
  editor,
  onClose,
}: {
  editor: Editor;
  onClose: () => void;
}) {
  const id = useId();
  const [href, setHref] = useState(() => String(editor.getAttributes('link').href ?? ''));
  const [error, setError] = useState<string | null>(null);
  const hasLink = editor.isActive('link');

  // Kiểm tra URL hợp lệ rồi áp dụng liên kết vào vùng chọn hiện tại.
  function apply() {
    const safe = safeLinkHref(href);
    if (!safe) {
      return setError(
        'Link phải bắt đầu bằng https://, mailto:, tel: hoặc / (trang trong web).',
      );
    }

    const chain = editor.chain().focus().extendMarkRange('link');
    // Nếu chưa bôi đen đoạn chữ nào và con trỏ không nằm trên link sẵn có thì chèn luôn URL làm chữ hiển thị.
    if (editor.state.selection.empty && !hasLink) {
      chain
        .insertContent({
          type: 'text',
          text: safe,
          marks: [{ type: 'link', attrs: { href: safe } }],
        })
        .run();
    } else {
      chain.setLink({ href: safe }).run();
    }
    onClose();
  }

  return (
    <Panel title="Chèn link" error={error}>
      <label htmlFor={`${id}-href`} className="text-sm font-bold text-ink">
        Địa chỉ link
      </label>
      <input
        id={`${id}-href`}
        type="url"
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        autoFocus
        placeholder="https://… hoặc /danh-muc/meo"
        value={href}
        onChange={(e) => {
          setHref(e.target.value);
          setError(null);
        }}
        onKeyDown={onEnter(apply)}
        className={INPUT}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={apply} className={PRIMARY}>
          {hasLink ? 'Cập nhật link' : 'Chèn link'}
        </button>
        {hasLink && (
          <button
            type="button"
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run();
              onClose();
            }}
            className={SECONDARY}
          >
            Bỏ link
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            editor.commands.focus();
            onClose();
          }}
          className={SECONDARY}
        >
          Huỷ
        </button>
      </div>
    </Panel>
  );
}

// Bảng nhập mô tả (alt) và tải ảnh từ máy lên để chèn vào nội dung trình soạn thảo.
export function ImagePanel({
  editor,
  onClose,
  onUploading,
}: {
  editor: Editor;
  onClose: () => void;
  onUploading?: (busy: boolean) => void;
}) {
  const id = useId();
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kiểm tra mô tả ảnh, tải file lên máy chủ rồi chèn thẻ ảnh vào vị trí con trỏ.
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    if (!alt.trim()) {
      return setError('Nhập mô tả ảnh trước (giúp người đọc và Google hiểu ảnh).');
    }

    setError(null);
    setBusy(true);
    onUploading?.(true);

    try {
      const res = await uploadAdminImage(file);
      const attrs = res.data ? markdownImage(alt, res.data.url) : null;
      if (!attrs) {
        return setError(res.error?.message || 'Chưa tải được ảnh lên.');
      }
      editor.chain().focus().setImage(attrs).run();
      onClose();
    } catch {
      setError('Chưa tải được ảnh lên. Kiểm tra mạng rồi thử lại.');
    } finally {
      setBusy(false);
      onUploading?.(false);
    }
  }

  return (
    <Panel title="Chèn ảnh" error={error}>
      <label htmlFor={`${id}-alt`} className="text-sm font-bold text-ink">
        Mô tả ảnh *
      </label>
      <input
        id={`${id}-alt`}
        type="text"
        maxLength={200}
        enterKeyHint="done"
        autoFocus
        placeholder="vd: Mèo con 2 tháng tuổi đang ăn pate"
        value={alt}
        onChange={(e) => {
          setAlt(e.target.value);
          setError(null);
        }}
        onKeyDown={onEnter(() => document.getElementById(`${id}-file`)?.click())}
        className={INPUT}
      />
      <div className="flex flex-wrap gap-2">
        <label
          htmlFor={`${id}-file`}
          className={`${PRIMARY} inline-flex cursor-pointer items-center focus-within:outline-2 ${busy ? 'opacity-60' : ''}`}
        >
          {busy ? 'Đang tải ảnh lên…' : 'Chọn ảnh từ máy'}
          <input
            id={`${id}-file`}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(e) => void onFile(e)}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            editor.commands.focus();
            onClose();
          }}
          className={SECONDARY}
        >
          Huỷ
        </button>
      </div>
      <p className="text-xs text-muted">JPG, PNG hoặc WebP, tối đa 15MB.</p>
    </Panel>
  );
}

'use client';

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Trường soạn thảo nội dung hỗ trợ chuyển đổi giữa chế độ soạn trực quan và mã nguồn Markdown.

import dynamic from 'next/dynamic';
import { useCallback, useState } from 'react';
import { applyTemplate, type DescriptionTemplate } from '../../../lib/productTemplates';

type Props = {
  value: string;
  error?: string;
  onChange: (v: string) => void;
  name?: string;
  label?: string;
  hint?: string;
  rows?: number;
  onUploading?: (busy: boolean) => void;
  // Các khung nội dung mẫu (dùng cho mô tả sản phẩm); khi chèn chỉ thêm phần còn thiếu, không ghi đè nội dung cũ.
  templates?: DescriptionTemplate[];
};

const DEFAULT_HINT =
  'Dùng thanh công cụ để in đậm, tạo danh sách, chèn link. Tối đa 20.000 ký tự.';
const MARKDOWN_HINT =
  '**đậm**, *nghiêng*, ## tiêu đề, - gạch đầu dòng, [link](https://…), ![mô tả ảnh](link ảnh).';

// Chỉ tải động Tiptap khi trường này xuất hiện (trang quản trị), không đưa vào bundle trang cửa hàng.
const RichTextEditor = dynamic(() => import('../editor/RichTextEditor'), {
  ssr: false,
  loading: () => (
    <div
      aria-busy="true"
      aria-label="Đang mở trình soạn thảo"
      className="h-64 animate-pulse rounded-[var(--radius-sm)] bg-line"
    />
  ),
});

// Mặc định dùng cho mô tả sản phẩm; form bài viết truyền riêng name / label / hint.
// Giá trị lưu dạng Markdown ở cả hai chế độ (ADR-024): "Soạn" để chỉnh như văn bản, "Markdown" để sửa mã nguồn.
export function MarkdownField({
  value,
  error,
  onChange,
  name = 'description',
  label = 'Mô tả',
  hint = DEFAULT_HINT,
  rows = 10,
  onUploading,
  templates = [],
}: Props) {
  const id = `f-${name}`;
  const [mode, setMode] = useState<'rich' | 'markdown'>('rich');
  const [lossy, setLossy] = useState(false);

  // Khi phát hiện nội dung có bảng hoặc HTML mà trình soạn chưa hỗ trợ, tự chuyển sang Markdown để giữ nguyên dữ liệu.
  const onLossy = useCallback(() => {
    setLossy(true);
    setMode('markdown');
  }, []);

  const describedBy = error ? `${id}-error` : `${id}-hint`;
  const tab = (on: boolean) =>
    `min-h-11 rounded-full px-4 text-sm font-bold ${
      on ? 'bg-brand-ink text-white' : 'border border-line text-ink'
    }`;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {mode === 'markdown' ? (
          <label id={`${id}-label`} htmlFor={id} className="text-sm font-bold text-ink">
            {label}
          </label>
        ) : (
          <span id={`${id}-label`} className="text-sm font-bold text-ink">
            {label}
          </span>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={mode === 'rich'}
            onClick={() => {
              setLossy(false);
              setMode('rich');
            }}
            className={tab(mode === 'rich')}
          >
            Soạn
          </button>
          <button
            type="button"
            aria-pressed={mode === 'markdown'}
            onClick={() => setMode('markdown')}
            className={tab(mode === 'markdown')}
          >
            Markdown
          </button>
        </div>
      </div>

      {templates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">Chèn khung có sẵn:</span>
          {templates.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                if (
                  value.trim() &&
                  !window.confirm(
                    `Thêm «${t.label}» xuống cuối mô tả hiện tại? Phần đã viết vẫn giữ nguyên.`,
                  )
                ) {
                  return;
                }
                onChange(applyTemplate(value, t.markdown));
              }}
              className="min-h-11 rounded-full border border-brand-ink px-4 text-sm font-bold text-brand-ink hover:bg-mint"
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {lossy && (
        <p role="status" className="rounded-card bg-peach px-3 py-2 text-sm text-orange-text">
          Nội dung có bảng hoặc mã HTML mà trình soạn chưa hỗ trợ, nên đang mở ở chế độ Markdown để không mất dữ liệu.
        </p>
      )}

      {mode === 'rich' ? (
        <RichTextEditor
          name={name}
          labelId={`${id}-label`}
          describedBy={describedBy}
          invalid={Boolean(error)}
          value={value}
          onChange={onChange}
          onLossy={onLossy}
          onUploading={onUploading}
        />
      ) : (
        <textarea
          id={id}
          name={name}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="w-full rounded-[var(--radius-sm)] border border-line bg-surface p-3 font-mono text-base text-ink"
        />
      )}

      <p id={`${id}-hint`} className="text-xs text-muted">
        {mode === 'markdown' ? MARKDOWN_HINT : hint}
      </p>
      {error && (
        <p id={`${id}-error`} className="text-sm text-pink-ink">
          {error}
        </p>
      )}
    </div>
  );
}

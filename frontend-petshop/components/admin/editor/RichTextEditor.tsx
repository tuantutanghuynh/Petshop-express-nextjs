'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trình soạn thảo văn bản trực quan kiểu Word (Tiptap) đọc và ghi trực tiếp định dạng Markdown.

import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { keepsMarkdown, richTextExtensions } from '../../../lib/richText';
import { EditorToolbar } from './EditorToolbar';

type Props = {
  name: string;
  labelId: string;
  describedBy: string;
  invalid: boolean;
  value: string;
  onChange: (markdown: string) => void;
  // Gọi khi nội dung chứa thành phần trình soạn thảo không giữ nguyên vẹn được (bảng, HTML thuần)
  // để trường nhập liệu chuyển về chế độ chỉnh sửa Markdown trực tiếp.
  onLossy: () => void;
  onUploading?: (busy: boolean) => void;
};

// Dùng kiểu hiển thị giống nội dung trang công khai (BlogArticle / mô tả sản phẩm)
// để nội dung admin thấy khi soạn khớp với giao diện người đọc nhìn thấy.
const CONTENT =
  'min-h-64 max-w-none px-3 py-3 text-base leading-[1.6] text-ink outline-none [&_a]:text-brand-ink [&_a]:underline [&_blockquote]:my-3 [&_blockquote]:border-l-4 [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:leading-[1.3] [&_h2]:font-extrabold [&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:leading-[1.3] [&_h3]:font-bold [&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-card [&_li]:ml-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_.ProseMirror-selectednode]:outline-2 [&_.ProseMirror-selectednode]:outline-brand-ink';

// Chế độ soạn thảo kiểu Word của MarkdownField (ADR-024).
// Được tải bằng next/dynamic (ssr: false) để gói Tiptap chỉ tải ở trang quản trị.
// Đọc và xuất Markdown trực tiếp; component cha giữ giá trị gốc.
export default function RichTextEditor({
  name,
  labelId,
  describedBy,
  invalid,
  value,
  onChange,
  onLossy,
  onUploading,
}: Props) {
  const [lossy] = useState(() => !keepsMarkdown(value));

  // Editor chỉ khởi tạo một lần; luôn đọc onChange mới nhất qua ref
  // để khi lưu không bao giờ dùng nhầm state cũ từ lần render đầu tiên.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const editor = useEditor({
    extensions: richTextExtensions(),
    content: lossy ? '' : value,
    contentType: 'markdown',
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: CONTENT,
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelId,
      },
    },
    onUpdate: ({ editor: e }) => onChangeRef.current(e.getMarkdown()),
  });

  // Nếu phát hiện nội dung dễ mất định dạng thì báo ngược lên để chuyển sang chế độ Markdown.
  useEffect(() => {
    if (lossy) {
      onLossy();
    }
  }, [lossy, onLossy]);

  // Cập nhật các thuộc tính hỗ trợ truy cập (lỗi, mô tả gợi ý) khi thay đổi sau khi tạo editor.
  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.setOptions({
      editorProps: {
        attributes: {
          class: CONTENT,
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-labelledby': labelId,
          'aria-describedby': describedBy,
          ...(invalid ? { 'aria-invalid': 'true' } : {}),
        },
      },
    });
  }, [editor, labelId, describedBy, invalid]);

  // Đồng bộ nội dung khi giá trị thay đổi từ bên ngoài (reset form, dữ liệu tải muộn);
  // các thay đổi do chính editor phát ra sẽ có nội dung trùng khớp nên được bỏ qua.
  useEffect(() => {
    if (editor && !editor.isDestroyed && !lossy && value !== editor.getMarkdown()) {
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
    }
  }, [editor, value, lossy]);

  if (lossy) {
    return null;
  }

  return (
    // Gắn name và tabIndex={-1} để focusFirstError (lib/forms.ts) có thể focus vào khung này,
    // sau đó tự động chuyển focus vào vùng nhập văn bản bên trong.
    <fieldset
      name={name}
      tabIndex={-1}
      onFocus={(e) => e.target === e.currentTarget && editor?.commands.focus()}
      className={`min-w-0 rounded-[var(--radius-sm)] border bg-surface focus-within:outline-2 focus-within:outline-brand-ink ${invalid ? 'border-pink-ink' : 'border-line'}`}
    >
      {editor ? (
        <>
          <EditorToolbar editor={editor} onUploading={onUploading} />
          <EditorContent editor={editor} />
        </>
      ) : (
        <div
          aria-busy="true"
          aria-label="Đang mở trình soạn thảo"
          className="h-64 animate-pulse bg-line"
        />
      )}
    </fieldset>
  );
}

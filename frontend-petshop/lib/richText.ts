// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Cấu hình trình soạn thảo rich text (TipTap) cho trang quản trị (ADR-024)
// và các hàm kiểm tra an toàn cho liên kết, hình ảnh và tương thích Markdown.

import { Editor, type Extensions } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { renderMarkdown } from './markdown';
import { isSameSitePath } from './safePath';

const LINK_PROTOCOLS = ['http', 'https', 'mailto', 'tel'];

// Trả về danh sách extension cho TipTap.
// Nội dung vẫn lưu dạng Markdown nên chỉ bật các tính năng mà cả Markdown và bộ lọc hiển thị công khai
// (lib/sanitize.ts) hỗ trợ: không gạch chân, không H1 (tiêu đề trang là H1 duy nhất; H2 dùng tạo mục lục).
export function richTextExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        protocols: LINK_PROTOCOLS,
        isAllowedUri: (url) => safeLinkHref(url) !== null,
      },
    }),
    Image.configure({ inline: false, allowBase64: false }),
    Markdown,
  ];
}

// Kiểm tra việc mở chuỗi Markdown trong rich text editor có bảo toàn nguyên vẹn kết quả hiển thị không.
// Nếu chứa bảng hoặc HTML thô làm lệch kết quả render, form sẽ mở ở chế độ Markdown thô
// để tránh việc lưu lại làm mất nội dung một cách âm thầm.
export function keepsMarkdown(markdown: string): boolean {
  if (!markdown.trim()) {
    return true;
  }

  const editor = new Editor({
    extensions: richTextExtensions(),
    content: markdown,
    contentType: 'markdown',
  });

  try {
    return renderMarkdown(editor.getMarkdown()) === renderMarkdown(markdown);
  } finally {
    editor.destroy();
  }
}

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i;

// Chuẩn hoá và kiểm tra an toàn liên kết quản trị viên nhập vào ô chèn link.
// Chấp nhận http(s) / mailto / tel, đường dẫn nội bộ ("/blog/x"), hoặc tên miền trần (tự thêm https://).
// Các dạng khác như javascript: hay protocol-relative (//...) đều bị từ chối và trả về null.
export function safeLinkHref(raw: string): string | null {
  const href = raw.trim();
  if (!href || /\s/.test(href)) {
    return null;
  }
  if (href.startsWith('/')) {
    return isSameSitePath(href) ? href : null;
  }

  const scheme = SCHEME.exec(href)?.[1]?.toLowerCase();
  if (scheme) {
    return LINK_PROTOCOLS.includes(scheme) ? href : null;
  }

  return BARE_DOMAIN.test(href) ? `https://${href}` : null;
}

// Tạo thuộc tính hợp lệ cho ảnh chèn vào Markdown: chỉ cho phép đường dẫn https:// (khớp ảnh tải lên
// và bộ hiển thị công khai), bắt buộc có mô tả alt và loại bỏ ngoặc vuông để tránh phá vỡ cú pháp ![alt](url).
export function markdownImage(alt: string, src: string): { src: string; alt: string } | null {
  const text = alt.replace(/[[\]]/g, '').trim();
  if (!text || !src.startsWith('https://')) {
    return null;
  }

  return { src, alt: text };
}

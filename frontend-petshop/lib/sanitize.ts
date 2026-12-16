// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Bộ lọc làm sạch HTML sinh ra từ Markdown trong trang quản trị (mô tả sản phẩm, bài viết, trang nội dung).
// Dùng sanitize-html thay cho isomorphic-dompurify vì DOMPurify cần jsdom trên server,
// mà jsdom 30 gọi require() tới gói chỉ hỗ trợ ES module khiến runtime Vercel trả lỗi 500 cho mọi trang động.

import sanitize from 'sanitize-html';

// Danh sách trắng (allow-list) khớp đúng với các thẻ mà marked tạo ra từ Markdown:
// không cho phép form, input, iframe, SVG hay inline style; link và ảnh chỉ nhận http(s)
// (kèm mailto/tel cho link) hoặc đường dẫn tương đối; giữ thuộc tính id trên h2 cho mục lục bài viết.
const OPTIONS: sanitize.IOptions = {
  allowedTags: [
    'p',
    'br',
    'hr',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'strong',
    'b',
    'em',
    'i',
    'del',
    's',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'a',
    'img',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ],
  allowedAttributes: {
    a: ['href', 'title'],
    img: ['src', 'alt', 'title'],
    h2: ['id'],
    ol: ['start'],
    th: ['align'],
    td: ['align'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
  },
  allowProtocolRelative: false,
  // Loại bỏ hoàn toàn nội dung bên trong thẻ script/style cùng với thẻ, không hiển thị thành chữ thường.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript'],
};

// Làm sạch chuỗi HTML theo danh sách thẻ và thuộc tính an toàn đã cấu hình.
export function sanitizeHtml(html: string): string {
  return sanitize(html, OPTIONS);
}

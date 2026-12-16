// Chuyển đổi nội dung Markdown sang HTML an toàn và export lại tiện ích tạo đoạn trích.

import { marked } from 'marked';
import { sanitizeHtml } from './sanitize';

export { excerptFromContent } from './excerpt';

// Chuyển chuỗi Markdown thành HTML đã được lọc sạch mã độc (XSS) trước khi render.
export function renderMarkdown(content: string | null | undefined): string {
  // Tuỳ chọn `async: false` buộc marked trả về string đồng bộ thay vì string | Promise<string>.
  const rawHtml = marked.parse(content || '', { async: false });
  return sanitizeHtml(rawHtml);
}

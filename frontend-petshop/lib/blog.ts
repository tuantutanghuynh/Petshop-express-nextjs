// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích xử lý nội dung, mục lục, danh mục và URL cho trang blog
// (unit test tại test/blog.test.ts).

import { sanitizeHtml } from './sanitize';
import { Marked, type Tokens } from 'marked';
import type { BlogPost } from './types';

const WORDS_PER_MINUTE = 200;

// Ước tính thời gian đọc ("x phút đọc"): đếm số từ sau khi bỏ ký tự Markdown (~200 từ/phút, tối thiểu 1).
export function readingMinutes(content: string | null | undefined): number {
  const words = (content ?? '')
    .replace(/[#*_`>~[\]()|-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

// Một mục trong bảng mục lục (lấy từ các tiêu đề H2 của bài viết).
export type TocItem = { id: string; text: string };

// Tạo id không dấu cho tiêu đề; luôn có tiền tố `muc-` để không trùng tên thuộc tính DOM ("name", "forms").
function headingSlug(text: string): string {
  const base = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base ? `muc-${base}` : 'muc';
}

// Lược bỏ thẻ HTML và ký tự nhấn mạnh Markdown để lấy văn bản thuần hiển thị trên mục lục.
const plainText = (raw: string) =>
  raw
    .replace(/<[^>]*>/g, '')
    .replace(/[*_`]/g, '')
    .trim();

// Chuyển Markdown bài viết sang HTML an toàn có gắn id cho mọi thẻ H2, đồng thời trích xuất mục lục.
// Tạo instance Marked mới mỗi lần gọi để bộ đếm trùng tiêu đề chỉ nằm trong phạm vi một bài viết,
// và luôn đi qua cùng bước sanitizeHtml như renderMarkdown (lib/sanitize.ts).
export function renderArticle(
  content: string | null | undefined,
): { html: string; toc: TocItem[] } {
  const toc: TocItem[] = [];
  const seen = new Map<string, number>();

  const marked = new Marked({
    renderer: {
      heading(
        this: { parser: { parseInline(tokens: Tokens.Heading['tokens']): string } },
        { tokens, depth, text }: Tokens.Heading,
      ) {
        const inner = this.parser.parseInline(tokens);
        if (depth !== 2) {
          return `<h${depth}>${inner}</h${depth}>\n`;
        }

        // Gắn hậu tố -2, -3... nếu trong bài có nhiều tiêu đề H2 tạo ra cùng một slug.
        const label = plainText(text);
        const base = headingSlug(label);
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const id = n === 1 ? base : `${base}-${n}`;
        toc.push({ id, text: label });
        return `<h2 id="${id}">${inner}</h2>\n`;
      },
    },
  });

  const html = sanitizeHtml(marked.parse(content || '', { async: false }));
  return { html, toc };
}

// Thông tin danh mục chủ đề blog kèm số lượng bài viết.
export type PostCategory = { name: string; slug: string; count: number };

// Tạo danh sách thẻ chủ đề cho /blog: chỉ gồm các danh mục thực sự có bài và sắp xếp nhiều bài nhất lên đầu
// để không bao giờ xuất hiện chip rỗng dẫn tới trang trống.
export function postCategories(posts: BlogPost[]): PostCategory[] {
  const bySlug = new Map<string, PostCategory>();
  for (const p of posts) {
    if (!p.category) {
      continue;
    }
    const entry = bySlug.get(p.category.slug) ?? {
      name: p.category.name,
      slug: p.category.slug,
      count: 0,
    };
    entry.count += 1;
    bySlug.set(p.category.slug, entry);
  }
  return [...bySlug.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'),
  );
}

const DATE = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

// Định dạng chuỗi ngày ISO sang dd/mm/yyyy theo múi giờ Việt Nam.
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

// Tạo đường dẫn trang danh sách blog kèm query chủ đề và phân trang (bỏ page=1).
export function blogListHref(state: { topic?: string; page?: number }): string {
  const params = new URLSearchParams();
  if (state.topic) {
    params.set('chu-de', state.topic);
  }
  if (state.page && state.page > 1) {
    params.set('page', String(state.page));
  }
  const query = params.toString();
  return query ? `/blog?${query}` : '/blog';
}

// Kiểm tra tham số `?chu-de=` từ URL: không truyền trả về undefined, slug sai định dạng trả về null (404).
export function parseTopicParam(raw: string | string[] | undefined): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  return typeof raw === 'string' && /^[a-z0-9-]{1,80}$/.test(raw) ? raw : null;
}

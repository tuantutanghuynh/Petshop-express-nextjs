// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Tạo đoạn trích văn bản thuần từ nội dung Markdown để dùng cho SEO và tóm tắt bài viết.
// Tách riêng khỏi lib/markdown.ts để các trang chỉ cần tóm tắt (JSON-LD, meta description)
// không phải nạp thêm bộ phân tích Markdown và bộ lọc HTML.

// Rút gọn nội dung khi bài viết chưa có excerpt/seoDescription, đồng thời loại bỏ ký tự
// cú pháp Markdown cơ bản (#, **, []...) để tránh hiển thị thô ra meta description.
export function excerptFromContent(
  content: string | null | undefined,
  maxLength = 155,
): string {
  const plain = (content || '')
    .replace(/[#*_`>[\]()~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return plain.length > maxLength ? `${plain.slice(0, maxLength)}...` : plain;
}

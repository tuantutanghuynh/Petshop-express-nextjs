// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Hiển thị thông tin phụ của bài viết (ngày đăng, tác giả và thời gian đọc).
import { formatDate, readingMinutes } from '../../lib/blog';
import type { BlogPost } from '../../lib/types';

// Hiển thị dạng "12/10/2026 · 5 phút đọc" (ưu tiên ngày xuất bản, fallback về ngày tạo cho bài cũ).
// Khi đặt trên nền mint (onMint): text-muted chỉ đạt độ tương phản 4.49:1,
// nên chuyển sang text-brand-deep (teal-deep) để đạt 4.96:1.
export function PostMeta({
  post,
  withAuthor = false,
  onMint = false,
}: {
  post: BlogPost;
  withAuthor?: boolean;
  onMint?: boolean;
}) {
  // Ưu tiên ngày xuất bản, nếu chưa có thì lấy ngày tạo bài viết
  const date = post.publishedAt ?? post.createdAt;

  return (
    <small className={`text-xs ${onMint ? 'text-brand-deep' : 'text-muted'}`}>
      <time dateTime={date}>{formatDate(date)}</time>
      {withAuthor && post.author?.fullName && ` · ${post.author.fullName}`} · {readingMinutes(post.content)} phút đọc
    </small>
  );
}

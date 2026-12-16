// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Khối hiển thị các bài viết kiến thức chăm sóc thú cưng mới nhất trên trang chủ.

import Image from 'next/image';
import Link from 'next/link';
import { readingMinutes } from '../../lib/blog';
import { imageSrc } from '../../lib/storefront';
import type { BlogPost } from '../../lib/types';
import { EmptyState } from '../ui/EmptyState';
import { SectionHeading } from '../ui/SectionHeading';

const DATE = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

// Khối mở rộng ngoài mock-up ban đầu: nối trang chủ tới các bài viết chăm sóc để tăng độ uy tín chủ đề (seo.md).
export function LatestPosts({ posts }: { posts: BlogPost[] | null }) {
  return (
    <section
      aria-labelledby="posts-title"
      className="mx-auto max-w-page px-4 md:px-6 py-6"
    >
      <SectionHeading
        id="posts-title"
        title="📖 Kiến thức chăm sóc"
        moreHref="/blog"
      />
      {posts === null ? (
        <EmptyState
          tone="error"
          message="Chưa tải được bài viết. Vui lòng thử lại sau ít phút."
        />
      ) : posts.length === 0 ? (
        <EmptyState message="Bài viết đầu tiên sắp ra mắt." />
      ) : (
        <ul className="grid gap-4 md:grid-cols-3">
          {posts.map((post) => {
            const src = imageSrc(post.coverImageUrl);
            const date = post.publishedAt ?? post.updatedAt;
            return (
              <li key={post.id}>
                <Link
                  href={`/blog/${encodeURIComponent(post.slug)}`}
                  className="group flex h-full flex-col gap-2 rounded-card border border-line bg-surface p-3"
                >
                  <div className="relative aspect-video overflow-hidden rounded-card bg-mint">
                    {src && (
                      <Image
                        src={src}
                        alt=""
                        fill
                        sizes="(min-width: 1024px) 460px, (min-width: 768px) 33vw, 100vw"
                        className="object-cover"
                      />
                    )}
                  </div>
                  <h3 className="text-base font-bold group-hover:underline">
                    {post.title}
                  </h3>
                  <small className="mt-auto text-xs text-muted">
                    <time dateTime={date}>{DATE.format(new Date(date))}</time> · {readingMinutes(post.content)} phút đọc
                  </small>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

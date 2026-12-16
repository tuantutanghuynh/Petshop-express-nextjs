// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Nhãn hiển thị chủ đề bài viết với màu sắc cố định theo từng slug.

// Bộ cặp màu nền và màu chữ từ bảng màu chuẩn (đều đạt độ tương phản ≥ 4.5:1).
const TONES = [
  'bg-mint text-brand-deep',
  'bg-yellow-bg text-yellow-ink',
  'bg-lavender text-purple-ink',
  'bg-pink-bg text-pink-ink',
];

// Băm slug chủ đề sang chỉ số màu cố định để mỗi chủ đề luôn có màu nhất quán giữa các trang.
function toneFor(slug: string): string {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

// Hiển thị nhãn chủ đề trên thẻ bài viết.
export function TopicBadge({ name, slug }: { name: string; slug: string }) {
  return (
    <span
      className={`inline-block w-fit rounded-full px-3 py-1 text-xs font-bold ${toneFor(slug)}`}
    >
      {name}
    </span>
  );
}

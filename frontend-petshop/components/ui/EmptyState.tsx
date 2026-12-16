// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component hộp thông báo trạng thái trống hoặc lỗi dùng chung cho các phần danh sách.
type Props = {
  message: string;
  tone?: 'empty' | 'error';
};

// Khung hiển thị trạng thái rỗng hoặc lỗi cho các danh sách. Gắn role="status" để trình đọc màn hình tự thông báo.
export function EmptyState({ message, tone = 'empty' }: Props) {
  return (
    <p
      role="status"
      className={`rounded-card px-4 py-6 text-center text-sm ${tone === 'error' ? 'bg-pink-bg text-pink-ink' : 'bg-surface-alt text-muted'}`}
    >
      {message}
    </p>
  );
}

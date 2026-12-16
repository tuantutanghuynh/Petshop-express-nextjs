// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component hiển thị hộp thông báo lỗi cấp độ form.

// Thông báo lỗi chung của form (sai mật khẩu, bị giới hạn tần suất, lỗi mạng).
// Gắn role="alert" để trình đọc màn hình đọc ngay lập tức.
export function FormAlert({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }

  return (
    <p
      role="alert"
      className="rounded-card bg-pink-bg px-4 py-3 text-sm text-pink-ink"
    >
      {message}
    </p>
  );
}

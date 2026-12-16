// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component trường ẩn bẫy spam (honeypot) giúp lọc các bot tự động điền form.

// Bẫy spam: người dùng thật không thấy hay di chuyển tới trường này (đẩy ra ngoài màn hình, bỏ tab,
// ẩn khỏi trình đọc màn hình) nhưng bot tự động điền form vẫn sẽ nhập vào. Không dùng display:none
// vì một số bot bỏ qua trường bị ẩn kiểu đó; backend sẽ âm thầm hủy mọi yêu cầu có điền trường này.
export function Honeypot() {
  return (
    <div
      aria-hidden="true"
      className="absolute -left-[9999px] h-px w-px overflow-hidden"
    >
      <label htmlFor="website_url">Website</label>
      <input
        id="website_url"
        name="website_url"
        type="text"
        tabIndex={-1}
        autoComplete="off"
      />
    </div>
  );
}

// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component icon mũi tên hướng xuống dùng cho các menu đóng/mở.

// Mũi tên xuống cho menu có thể mở rộng. Dùng SVG thay vì ký tự "▾" vì font Be Vietnam Pro
// không hỗ trợ glyph này nên font dự phòng sẽ vẽ thành một dấu chấm.
export function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      className={`size-3 shrink-0 transition-transform ${className}`}
    >
      <path
        d="M2 4l4 4 4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

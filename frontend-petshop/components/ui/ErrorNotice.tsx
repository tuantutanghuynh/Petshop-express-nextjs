// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 9/11] Xem: docs/REBUILD_INDEX.md
// Component hiển thị giao diện thông báo sự cố cho các màn hình lỗi.
import Link from 'next/link';

type Props = {
  digest?: string;
  retry: () => void;
  homeHref: string;
};

// Nội dung chính của các màn hình lỗi (app/error.tsx, app/admin/error.tsx).
// Mã digest là thông tin duy nhất Next.js trả về trình duyệt, dùng để đối chiếu lỗi thật trong server log.
export function ErrorNotice({ digest, retry, homeHref }: Props) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center"
    >
      <p aria-hidden="true" className="text-5xl">
        🐾
      </p>
      <h1 className="text-2xl leading-[1.3] font-extrabold text-ink">
        Trang này đang gặp sự cố
      </h1>
      <p>Có thể máy chủ đang khởi động lại. Bạn thử lại sau ít giây nhé.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={retry}
          className="min-h-11 rounded-full bg-brand-ink px-6 font-bold text-white"
        >
          Thử lại
        </button>
        <Link
          href={homeHref}
          className="inline-flex min-h-11 items-center rounded-full border border-line px-6 font-bold text-ink"
        >
          Về trang đầu
        </Link>
      </div>
      {digest && <p className="text-xs text-muted">Mã lỗi: {digest}</p>}
    </div>
  );
}

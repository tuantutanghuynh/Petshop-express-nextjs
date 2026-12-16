// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang xác nhận đăng ký nhận bản tin qua email bằng token trong URL.
import type { Metadata } from 'next';
import { ConfirmSubscription } from '../../components/newsletter/ConfirmSubscription';

// Trang riêng tư mở từ email xác nhận nhận tin. Vì token nằm trên URL nên đặt no-referrer
// để không rò rỉ Referer ra ngoài và chặn không cho công cụ tìm kiếm index.
export const metadata: Metadata = {
  title: 'Xác nhận đăng ký nhận tin',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Props = {
  searchParams: Promise<{ token?: string | string[] }>;
};

// Đọc token xác nhận từ query string và truyền xuống component xử lý xác nhận.
export default async function ConfirmSubscriptionPage({ searchParams }: Props) {
  const { token } = await searchParams;

  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 py-8 md:px-6">
      <h1 className="mb-6 text-2xl leading-[1.3] font-extrabold">Xác nhận đăng ký nhận tin</h1>
      <ConfirmSubscription token={typeof token === 'string' ? token : ''} />
    </main>
  );
}

// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang huỷ đăng ký nhận bản tin email thông qua token trong đường dẫn.
import type { Metadata } from 'next';
import { UnsubscribeButton } from '../../components/newsletter/UnsubscribeButton';

// Trang riêng tư mở từ email chào mừng; vì URL chứa token nên chặn index và không gửi Referer ra ngoài.
export const metadata: Metadata = {
  title: 'Huỷ đăng ký nhận tin',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Props = {
  searchParams: Promise<{ token?: string | string[] }>;
};

// Hiển thị giao diện xác nhận huỷ đăng ký nhận tin dựa trên token từ query string.
export default async function UnsubscribePage({ searchParams }: Props) {
  const { token } = await searchParams;

  return (
    <main id="main" className="mx-auto w-full max-w-md px-4 py-8 md:px-6">
      <h1 className="mb-6 text-2xl leading-[1.3] font-extrabold">Huỷ đăng ký nhận tin</h1>
      <UnsubscribeButton token={typeof token === 'string' ? token : ''} />
    </main>
  );
}

// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Trang gửi yêu cầu tư vấn và báo giá theo danh sách sản phẩm của khách.
import type { Metadata } from 'next';
import { QuoteView } from '../../components/quote/QuoteView';
import { Breadcrumb } from '../../components/ui/Breadcrumb';

// Trang biểu mẫu gắn với danh sách riêng của từng khách truy cập nên không lập chỉ mục.
export const metadata: Metadata = {
  title: 'Tư vấn báo giá',
  robots: { index: false, follow: true },
};

// Hiển thị breadcrumb, phần giới thiệu ngắn và biểu mẫu gửi yêu cầu báo giá.
export default function QuotePage() {
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-page px-4 pb-8 md:px-6">
      <Breadcrumb
        crumbs={[
          { name: 'Trang chủ', path: '/' },
          { name: 'Tư vấn báo giá' },
        ]}
      />
      <h1 className="text-[clamp(1.5rem,1.1rem+1.6vw,2.1rem)] font-extrabold">Nhờ shop tư vấn &amp; báo giá</h1>
      <p className="mt-2 mb-6 max-w-prose">Không cần tài khoản. Để lại số điện thoại, shop gọi lại để tư vấn và chốt đơn.</p>
      <QuoteView />
    </main>
  );
}

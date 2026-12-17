// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Root layout của toàn bộ cửa hàng: cấu hình font chữ, SEO metadata, viewport và khung giao diện chung.
import type { Metadata, Viewport } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import type { ReactNode } from 'react';
import { BottomNav } from '../components/layout/BottomNav';
import { SiteFooter } from '../components/layout/SiteFooter';
import { SiteHeader } from '../components/layout/SiteHeader';
import { StoreChrome } from '../components/layout/StoreChrome';
import { HOME_TITLE, SITE_DESCRIPTION, SITE_NAME, siteUrl } from '../lib/site';
import { getShopCategories } from '../services/catalog';
import { getContentPages, getMegaMenus, getShopInfo } from '../services/content';
import './globals.css';

// ---- [Giai đoạn 7 — Nền móng Frontend] Font chữ, Metadata & Viewport ----
// Font sans-serif bo tròn theo thiết kế; bắt buộc có subset "vietnamese" để tránh fallback
// sang font khác ở các ký tự có dấu tiếng Việt (ư, ơ, ế…) ngay giữa từ.
const beVietnam = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  // Chỉ tải 3 độ đậm để giảm số file font nằm trên đường tải chính của hero text (LCP).
  weight: ['400', '700', '800'],
  display: 'swap',
  variable: '--font-be-vietnam',
});

// Metadata SEO mặc định dùng chung cho toàn bộ trang con.
export const metadata: Metadata = {
  // Mọi đường dẫn canonical / Open Graph tương đối đều ghép theo domain từ NEXT_PUBLIC_SITE_URL
  // (lib/site.ts), không hardcode tên miền.
  metadataBase: new URL(siteUrl()),
  title: {
    default: HOME_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    siteName: SITE_NAME,
    locale: 'vi_VN',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
  },
  // Cố ý không đặt `robots` ở đây vì cấu hình robots ở từng trang con sẽ ghi đè.
  // Môi trường staging/preview được chặn index bằng header X-Robots-Tag trong next.config.ts.
};

// Cấu hình viewport tối ưu cho điện thoại có tai thỏ và bàn phím ảo.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Cho phép layout dùng env(safe-area-inset-*) trên điện thoại có tai thỏ (thanh điều hướng dưới).
  viewportFit: 'cover',
  // Thu gọn vùng hiển thị khi bàn phím ảo bật lên thay vì che mất ô nhập liệu đang focus.
  interactiveWidget: 'resizes-content',
  themeColor: '#087878',
};

// ---- [Giai đoạn 7 (khung HTML) + mở rộng ở Giai đoạn 9 (Header, Mega Menu, Footer, BottomNav)] ----
// Layout gốc tải dữ liệu dùng chung cho header/footer và bọc toàn bộ nội dung trang.
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Dữ liệu header/footer cho mọi trang; mỗi nguồn đều có cache (ISR) và xử lý lỗi mềm.
  const [shop, categories, pages, megaMenus] = await Promise.all([
    getShopInfo(),
    getShopCategories().catch((err: unknown) => {
      console.error('layout: could not load categories', err);
      return [];
    }),
    getContentPages(),
    getMegaMenus(), // không ném lỗi khi thất bại
  ]);

  return (
    <html lang="vi" className={beVietnam.variable}>
      <body className="min-h-dvh antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-full focus:bg-surface focus:px-4 focus:py-2"
        >
          Bỏ qua tới nội dung chính
        </a>
        <StoreChrome
          header={
            <SiteHeader
              phone={shop.phone}
              announcements={shop.announcements}
              categories={categories}
              megaMenus={megaMenus}
            />
          }
          footer={
            <SiteFooter
              shop={shop}
              categories={categories}
              pages={pages}
            />
          }
          bottomNav={<BottomNav />}
        >
          {children}
        </StoreChrome>
      </body>
    </html>
  );
}

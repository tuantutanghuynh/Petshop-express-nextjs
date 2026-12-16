// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Thanh đầu trang (header) của cửa hàng theo wireframe cho cả di động và máy tính.
// Chỉ các nút tương tác nhỏ là Client Component; nội dung bảng mega menu được render sẵn trên server tại đây.

import Link from 'next/link';
import type { CategoryNode } from '../../lib/categoryTree';
import type { MegaMenuExtras } from '../../lib/megaMenu';
import { AccountControl } from '../cart/AccountControl';
import { CartLink } from '../cart/CartLink';
import { SearchForm } from '../search/SearchForm';
import { AnnouncementBar } from './AnnouncementBar';
import { Logo } from './Logo';
import { MainNav } from './MainNav';
import { MegaMenu } from './MegaMenu';
import { MegaMenuPanel } from './MegaMenuPanel';
import { MobileMenu } from './MobileMenu';
import { FEATURED_CATEGORY_SLUGS, MAIN_NAV } from './navLinks';

type Props = {
  phone?: string;
  announcements: string[] | null;
  categories: CategoryNode[];
  megaMenus: Record<string, MegaMenuExtras>;
};

// Hiển thị thanh thông báo, hàng công cụ (menu ☰, logo, tìm kiếm, tài khoản, giỏ hàng) và hàng điều hướng desktop.
export function SiteHeader({ phone, announcements, categories, megaMenus }: Props) {
  // Chuẩn bị danh sách loài có mega menu theo thứ tự ưu tiên và render sẵn panel phía server.
  const species = FEATURED_CATEGORY_SLUGS.flatMap((slug) => {
    const node = categories.find((c) => c.slug === slug);
    if (!node) {
      return [];
    }
    const extras = megaMenus[slug] ?? { banner: null, brands: [] };
    return [
      {
        slug,
        name: node.name,
        panel: <MegaMenuPanel node={node} extras={extras} />,
      },
    ];
  });
  const links = MAIN_NAV;
  const tel = phone?.replace(/[^\d+]/g, '');

  return (
    <>
      <AnnouncementBar items={announcements} />

      <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
        {/* Dưới 240px (khi phóng to 200% trên điện thoại), bốn nút 44px chỉ vừa hàng khi bỏ khoảng cách. */}
        <div className="mx-auto flex min-h-14 max-w-page items-center gap-2 px-4 max-[239px]:gap-0 max-[239px]:px-2 md:gap-6 md:px-6 lg:min-h-[76px]">
          <MobileMenu links={links} categories={categories} phone={phone} />
          <Logo />
          <div className="hidden min-w-0 flex-1 md:block">
            <SearchForm compact categories={categories} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1 max-[239px]:gap-0 md:ml-0">
            <Link
              href="/tim-kiem"
              aria-label="Tìm kiếm"
              className="grid size-11 place-items-center rounded-full text-xl hover:bg-mint md:hidden"
            >
              <span aria-hidden="true">🔍</span>
            </Link>
            <span className="hidden md:contents">
              <AccountControl />
            </span>
            <CartLink />
          </div>
        </div>

        {/* Hàng menu cần khoảng ~830px cho 8 mục nên chỉ hiện từ breakpoint lg; từ md đến lg
            ngăn kéo ☰ (MobileMenu) đảm nhiệm các liên kết này. Canh giữa kiểu "safe" sẽ tự lùi về đầu
            hàng nếu bị tràn để các mục đầu tiên không bị cắt mất. */}
        <nav aria-label="Điều hướng chính" className="hidden border-t border-line lg:block">
          <div className="mx-auto flex max-w-page items-center gap-3 px-4 py-1.5 [justify-content:safe_center] md:px-6">
            {/* Thứ tự: Trang chủ, các mega menu theo loài, sau đó là các liên kết còn lại. */}
            <MainNav links={links.slice(0, 1)} />
            {species.length > 0 && <MegaMenu items={species} />}
            <MainNav links={links.slice(1)} />
            {tel && (
              <a
                href={`tel:${tel}`}
                className="hidden min-h-11 shrink-0 items-center gap-1 px-2 text-sm font-extrabold text-ink lg:flex"
              >
                <span aria-hidden="true">☎</span> Hotline <span className="hidden xl:inline">{phone}</span>
              </a>
            )}
          </div>
        </nav>
      </header>
    </>
  );
}

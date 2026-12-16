// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Cấu hình các liên kết điều hướng của website (menu chính desktop, loài nổi bật và thanh tab di động).
// Mọi đường dẫn khai báo ở đây đều trỏ đến trang tồn tại thực tế.

import { MEGA_MENU_SLUGS } from '../../lib/megaMenu';

// Kiểu dữ liệu cho một mục điều hướng.
// narrowHidden: ẩn khỏi thanh tab điện thoại dưới 240px (phóng to 200%) để các tab còn lại giữ vùng chạm 44px;
// người dùng vẫn truy cập được trang đó qua menu ☰.
export type NavLink = {
  href: string;
  label: string;
  icon: string;
  shortLabel?: string;
  narrowHidden?: boolean;
};

// Hàng menu trên desktop; các mega menu theo loài ("Chó ▾", "Mèo ▾") được chèn thêm ở SiteHeader
// vì dữ liệu lấy từ danh mục thay vì cố định trong mã nguồn.
export const MAIN_NAV: NavLink[] = [
  { href: '/', label: 'Trang chủ', icon: '🏠' },
  { href: '/san-pham', label: 'Sản phẩm', icon: '▦' },
  { href: '/blog', label: 'Kiến thức', icon: '📖' },
  { href: '/gallery', label: 'Thư viện ảnh', icon: '🖼' },
  { href: '/tu-van-bao-gia', label: 'Tư vấn báo giá', icon: '💬' },
  { href: '/lien-he', label: 'Liên hệ', icon: '☎' },
];

// Các loài hiển thị mega menu theo đúng thứ tự trên thanh điều hướng ("Chó ▾", "Mèo ▾").
export const FEATURED_CATEGORY_SLUGS = MEGA_MENU_SLUGS;

// Thanh tab dưới đáy màn hình điện thoại: trang chủ, danh mục, kiến thức, giỏ hàng, tài khoản.
export const BOTTOM_TABS: NavLink[] = [
  { href: '/', label: 'Trang chủ', icon: '🏠' },
  { href: '/san-pham', label: 'Danh mục', icon: '▦' },
  { href: '/blog', label: 'Kiến thức', icon: '📖', narrowHidden: true },
  { href: '/gio-hang', label: 'Giỏ hàng', icon: '🛒' },
  { href: '/tai-khoan', label: 'Tài khoản', icon: '👤' },
];

// Kiểm tra một liên kết có đang được chọn ứng với pathname hiện tại không.
// "/blog/abc" vẫn đánh dấu "Kiến thức"; "/" chỉ khớp chính nó; "/danh-muc/*" được tính là mục sản phẩm.
export function isActive(pathname: string, href: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }
  if (
    href === '/san-pham' &&
    (pathname.startsWith('/danh-muc/') || pathname.startsWith('/san-pham/'))
  ) {
    return true;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

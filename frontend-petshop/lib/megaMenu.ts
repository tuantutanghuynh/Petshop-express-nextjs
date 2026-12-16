// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Xử lý cấu hình banner và danh sách thương hiệu nổi bật cho mega menu Chó / Mèo.
// Dữ liệu được chỉnh sửa tại /admin/cau-hinh và lưu dạng JSON dưới khoá mega_menu_<slug>.

import { isSafeHref } from './storefront';

export const MEGA_MENU_SLUGS = ['cho', 'meo'];
export const MAX_MENU_BRANDS = 8;
export const MAX_BRAND_NAME = 60;
const MAX_BANNER_TITLE = 80;

export type MegaMenuBanner = {
  image: string;
  title: string;
  href: string | null;
};

export type MegaMenuBrand = {
  name: string;
  logo: string | null;
};

export type MegaMenuExtras = {
  banner: MegaMenuBanner | null;
  brands: MegaMenuBrand[];
};

// Tạo tên khoá cấu hình mega menu tương ứng với slug loài thú cưng.
export const megaMenuKey = (slug: string) => `mega_menu_${slug}`;

const EMPTY: MegaMenuExtras = { banner: null, brands: [] };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const httpsUrl = (v: unknown) => (text(v).startsWith('https://') ? text(v) : null);

// Phân tích chuỗi JSON cấu hình mega menu; các trường không hợp lệ sẽ bị bỏ qua
// để menu vẫn hiển thị được cây danh mục ngay cả khi thiếu banner hoặc thương hiệu.
export function parseMegaMenu(raw: string | undefined): MegaMenuExtras {
  let value: unknown;

  try {
    value = raw ? JSON.parse(raw) : undefined;
  } catch {
    // Cấu hình bị lỗi cú pháp JSON thì coi như chưa thiết lập
    return EMPTY;
  }

  if (!isObject(value)) {
    return EMPTY;
  }

  // Kiểm tra và chuẩn hoá thông tin banner (chỉ nhận ảnh https và liên kết an toàn)
  const b = isObject(value.banner) ? value.banner : {};
  const image = httpsUrl(b.image);
  const href = text(b.href);
  const banner = image
    ? {
        image,
        title: text(b.title).slice(0, MAX_BANNER_TITLE),
        href: href && isSafeHref(href) ? href : null,
      }
    : null;

  // Lọc và giới hạn danh sách thương hiệu nổi bật hợp lệ
  const brands = (Array.isArray(value.brands) ? value.brands : [])
    .filter(isObject)
    .map((x) => ({ name: text(x.name), logo: httpsUrl(x.logo) }))
    .filter((x) => x.name.length > 0 && x.name.length <= MAX_BRAND_NAME)
    .slice(0, MAX_MENU_BRANDS);

  return { banner, brands };
}

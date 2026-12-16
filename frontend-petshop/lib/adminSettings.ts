// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 4/4] Xem: docs/REBUILD_INDEX.md
// Ánh xạ hai chiều và kiểm tra hợp lệ giữa cấu hình lưu trong DB với form /admin/cau-hinh
// (test/adminSettings.test.ts). formToSettings chặn trước các giá trị mà trang công khai sẽ âm thầm
// bỏ qua, giúp chủ shop thấy lỗi ngay tại trường nhập thay vì banner không hiện ngoài trang chủ.

import type { FieldErrors } from './forms';
import {
  CONTENT_PAGES,
  MAX_ANNOUNCEMENTS,
  SETTING_KEYS,
  parseAnnouncements,
  parseCategoryImages,
} from './settings';
import {
  HERO_SLIDES_KEY,
  LEGACY_HERO_KEYS,
  MAX_HERO_SLIDES,
  legacyHero,
} from './heroSlides';
import {
  CATEGORY_CIRCLES_KEY,
  MAX_CATEGORY_CIRCLES,
  MAX_CIRCLE_LABEL,
  parseCategoryCircles,
} from './categoryCircles';
import {
  MAX_BRAND_NAME,
  MAX_MENU_BRANDS,
  MEGA_MENU_SLUGS,
  megaMenuKey,
  parseMegaMenu,
} from './megaMenu';
import { isSafeHref, parseSocialLinks } from './storefront';

export const PROMO_SLOTS = 5;
const promoKey = (i: number) => `homepage_promo_${i + 1}`;

const SHOP_KEYS = {
  phone: 'shop_phone',
  zalo: 'shop_zalo',
  email: 'shop_email',
  address: 'shop_address',
  hours: 'shop_hours',
} as const;

const BANK_KEYS = {
  name: 'bank_name',
  account: 'bank_account',
  holder: 'bank_holder',
} as const;

// Toàn bộ danh sách key cấu hình cần tải khi mở trang /admin/cau-hinh.
export const ADMIN_SETTING_KEYS: string[] = [
  SETTING_KEYS.announcements,
  SETTING_KEYS.categoryImages,
  CATEGORY_CIRCLES_KEY,
  ...LEGACY_HERO_KEYS,
  HERO_SLIDES_KEY,
  ...Array.from({ length: PROMO_SLOTS }, (_, i) => promoKey(i)),
  ...Object.values(SHOP_KEYS),
  'shop_social_links',
  ...Object.values(BANK_KEYS),
  ...CONTENT_PAGES.map((p) => p.key),
  ...MEGA_MENU_SLUGS.map(megaMenuKey),
];

export type PromoForm = {
  enabled: boolean;
  big: string;
  title: string;
  subtitle: string;
  cta: string;
  href: string;
  image: string;
  startsAt: string;
  endsAt: string;
};

// Cấu hình mega menu cho một loài thú cưng: gồm banner bên phải và tối đa MAX_MENU_BRANDS dòng
// thương hiệu (các dòng trống sẽ bị bỏ qua khi lưu).
export type MegaMenuForm = {
  bannerImage: string;
  bannerTitle: string;
  bannerHref: string;
  brands: { name: string; logo: string }[];
};

type Keyed<T extends Record<string, string>> = { -readonly [K in keyof T]: string };

export type SettingsForm = {
  announcements: string[];
  heroSlides: HeroSlideForm[];
  promos: PromoForm[];
  categoryImages: Record<string, string>;
  shop: Keyed<typeof SHOP_KEYS> & { socialLinks: string };
  bank: Keyed<typeof BANK_KEYS>;
  // Nội dung Markdown của các trang thông tin do chủ shop viết, đánh chỉ mục theo CONTENT_PAGES.
  pages: Record<string, string>;
  // Cấu hình mega menu theo từng slug loài thú cưng (MEGA_MENU_SLUGS).
  megaMenus: Record<string, MegaMenuForm>;
  // Các vòng tròn "Tìm theo phân loại", luôn đủ MAX_CATEGORY_CIRCLES dòng (dòng trống bỏ qua khi lưu).
  circles: CircleForm[];
};

export type CircleForm = {
  label: string;
  href: string;
  image: string;
};

const EMPTY_PROMO: PromoForm = {
  enabled: true,
  big: '',
  title: '',
  subtitle: '',
  cta: '',
  href: '',
  image: '',
  startsAt: '',
  endsAt: '',
};

// Đọc nhóm key phẳng từ object settings sang các field tương ứng trong form.
function readKeys<T extends Record<string, string>>(
  keys: T,
  s: Record<string, string>,
): Keyed<T> {
  return Object.fromEntries(
    Object.entries(keys).map(([field, key]) => [field, s[key] ?? '']),
  ) as Keyed<T>;
}

// Parse JSON của một slot banner khuyến mãi về dữ liệu form; trả về mẫu rỗng nếu JSON lỗi.
function readPromo(raw: string | undefined): PromoForm {
  try {
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const str = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');

    return {
      enabled: v.enabled !== false,
      big: str('big'),
      title: str('title'),
      subtitle: str('subtitle'),
      cta: str('cta'),
      href: str('href'),
      image: str('image'),
      startsAt: str('startsAt'),
      endsAt: str('endsAt'),
    };
  } catch {
    return { ...EMPTY_PROMO };
  }
}

// Parse JSON mega menu và đệm đủ MAX_MENU_BRANDS dòng thương hiệu cho form nhập liệu.
function readMegaMenu(raw: string | undefined): MegaMenuForm {
  const m = parseMegaMenu(raw);

  return {
    bannerImage: m.banner?.image ?? '',
    bannerTitle: m.banner?.title ?? '',
    bannerHref: m.banner?.href ?? '',
    brands: Array.from({ length: MAX_MENU_BRANDS }, (_, i) => ({
      name: m.brands[i]?.name ?? '',
      logo: m.brands[i]?.logo ?? '',
    })),
  };
}

export type HeroSlideForm = {
  enabled: boolean;
  badge: string;
  title: string;
  accent: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  cta2Label: string;
  cta2Href: string;
  image: string;
  startsAt: string;
  endsAt: string;
};

export const EMPTY_HERO_SLIDE: HeroSlideForm = {
  enabled: true,
  badge: '',
  title: '',
  accent: '',
  subtitle: '',
  ctaLabel: '',
  ctaHref: '',
  cta2Label: '',
  cta2Href: '',
  image: '',
  startsAt: '',
  endsAt: '',
};

const SLIDE_TEXT = [
  'badge',
  'title',
  'accent',
  'subtitle',
  'ctaLabel',
  'ctaHref',
  'cta2Label',
  'cta2Href',
  'image',
  'startsAt',
  'endsAt',
] as const;

// Đọc toàn bộ hero slide đã lưu (kể cả đang tắt hoặc ngoài lịch) để chủ shop chỉnh sửa.
// Trước lần lưu đầu tiên, slide 1 lấy đúng nội dung trang chủ đang hiển thị (các key hero cũ + mặc định).
function readHeroSlides(s: Record<string, string>): HeroSlideForm[] {
  const raw = s[HERO_SLIDES_KEY];
  if (!raw) {
    const h = legacyHero(s);
    return [
      {
        ...EMPTY_HERO_SLIDE,
        badge: h.badge,
        title: h.title,
        accent: h.accent,
        subtitle: h.subtitle,
        ctaLabel: h.ctaLabel,
        ctaHref: h.ctaHref,
        cta2Label: h.cta2?.label ?? '',
        cta2Href: h.cta2?.href ?? '',
        image: s.homepage_hero_image ?? '',
      },
    ];
  }

  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    // Dữ liệu hỏng thì khởi tạo lại từ danh sách trống.
    list = [];
  }

  return (Array.isArray(list) ? list : [])
    .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    .slice(0, MAX_HERO_SLIDES)
    .map((v) => ({
      ...EMPTY_HERO_SLIDE,
      ...Object.fromEntries(SLIDE_TEXT.map((k) => [k, typeof v[k] === 'string' ? v[k] : ''])),
      enabled: v.enabled !== false,
    }));
}

// Đọc danh sách vòng tròn phân loại đang hiển thị trên trang chủ (dùng mặc định nếu chưa lưu)
// và đệm đủ số dòng MAX_CATEGORY_CIRCLES cho form.
function readCircles(s: Record<string, string>): CircleForm[] {
  const shown = parseCategoryCircles(
    s[CATEGORY_CIRCLES_KEY],
    parseCategoryImages(s[SETTING_KEYS.categoryImages]),
  );

  return Array.from({ length: MAX_CATEGORY_CIRCLES }, (_, i) => ({
    label: shown[i]?.label ?? '',
    href: shown[i]?.href ?? '',
    image: shown[i]?.image ?? '',
  }));
}

// Chuyển bản đồ key-value cấu hình từ API sang cấu trúc dữ liệu đầy đủ cho form /admin/cau-hinh.
export function settingsToForm(s: Record<string, string>): SettingsForm {
  const lines = parseAnnouncements(s[SETTING_KEYS.announcements]) ?? [];

  return {
    announcements: Array.from({ length: MAX_ANNOUNCEMENTS }, (_, i) => lines[i] ?? ''),
    heroSlides: readHeroSlides(s),
    promos: Array.from({ length: PROMO_SLOTS }, (_, i) => readPromo(s[promoKey(i)])),
    categoryImages: parseCategoryImages(s[SETTING_KEYS.categoryImages]),
    shop: {
      ...readKeys(SHOP_KEYS, s),
      socialLinks: parseSocialLinks(s.shop_social_links).join('\n'),
    },
    bank: readKeys(BANK_KEYS, s),
    pages: Object.fromEntries(CONTENT_PAGES.map((p) => [p.key, s[p.key] ?? ''])),
    megaMenus: Object.fromEntries(
      MEGA_MENU_SLUGS.map((slug) => [slug, readMegaMenu(s[megaMenuKey(slug)])]),
    ),
    circles: readCircles(s),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isHttps = (v: string) => v.startsWith('https://');

// Chuyển cấu hình mega_menu_<slug> thành JSON, hoặc "" khi không có cả banner lẫn thương hiệu.
// Banner bắt buộc phải có ảnh (chỉ có tiêu đề/link sẽ không hiển thị được); thương hiệu phải có tên
// vì bộ lọc "?thuong-hieu=" so khớp trực tiếp với Product.brand.
function writeMegaMenu(slug: string, f: MegaMenuForm, errors: FieldErrors): string {
  const at = (k: string) => `megaMenus.${slug}.${k}`;
  const image = f.bannerImage.trim();
  const title = f.bannerTitle.trim();
  const href = f.bannerHref.trim();

  if (image && !isHttps(image)) {
    errors[at('bannerImage')] = 'Ảnh phải là link https://';
  }
  if (!image && (title || href)) {
    errors[at('bannerImage')] = 'Chọn ảnh banner (hoặc xoá tiêu đề và link)';
  }
  if (href && !isSafeHref(href)) {
    errors[at('bannerHref')] = 'Link phải bắt đầu bằng / hoặc https://';
  }

  const brands = f.brands.flatMap((b, i) => {
    const name = b.name.trim();
    const logo = b.logo.trim();
    if (!name && !logo) {
      return [];
    }

    if (!name) {
      errors[at(`brands.${i}.name`)] = 'Nhập tên thương hiệu';
    } else if (name.length > MAX_BRAND_NAME) {
      errors[at(`brands.${i}.name`)] = `Tối đa ${MAX_BRAND_NAME} ký tự`;
    }
    if (logo && !isHttps(logo)) {
      errors[at(`brands.${i}.logo`)] = 'Ảnh phải là link https://';
    }

    return [{ name, ...(logo && { logo }) }];
  });

  if (!image && brands.length === 0) {
    return '';
  }

  return JSON.stringify({
    ...(image && {
      banner: {
        image,
        ...(title && { title }),
        ...(href && { href }),
      },
    }),
    brands,
  });
}

// Chuyển danh sách hero slide thành JSON cho key homepage_hero_slides (luôn là mảng, có thể rỗng
// để trang chủ quay về hero mặc định). Dòng trống bị bỏ; slide có nội dung phải có tiêu đề,
// và nút bấm phải đi kèm link hợp lệ.
function writeHeroSlides(rows: HeroSlideForm[], errors: FieldErrors): string {
  const out = rows.flatMap((raw, i) => {
    const v = Object.fromEntries(
      SLIDE_TEXT.map((k) => [k, raw[k].trim()]),
    ) as Record<(typeof SLIDE_TEXT)[number], string>;

    if (SLIDE_TEXT.every((k) => !v[k])) {
      return [];
    }

    const at = (k: string) => `heroSlides.${i}.${k}`;
    if (!v.title) {
      errors[at('title')] = 'Nhập tiêu đề';
    }

    for (const [label, href] of [
      ['ctaLabel', 'ctaHref'],
      ['cta2Label', 'cta2Href'],
    ] as const) {
      if (v[href] && !isSafeHref(v[href])) {
        errors[at(href)] = 'Link phải bắt đầu bằng / hoặc https://';
      } else if (v[label] && !v[href]) {
        errors[at(href)] = 'Nhập link cho nút này';
      }
    }

    if (v.image && !isHttps(v.image)) {
      errors[at('image')] = 'Ảnh phải là link https://';
    }
    if (v.startsAt && !DAY.test(v.startsAt)) {
      errors[at('startsAt')] = 'Ngày không hợp lệ';
    }
    if (v.endsAt && !DAY.test(v.endsAt)) {
      errors[at('endsAt')] = 'Ngày không hợp lệ';
    }
    if (v.startsAt && v.endsAt && v.endsAt < v.startsAt) {
      errors[at('endsAt')] = 'Ngày kết thúc phải sau ngày bắt đầu';
    }

    return [
      {
        enabled: raw.enabled,
        ...Object.fromEntries(SLIDE_TEXT.filter((k) => v[k]).map((k) => [k, v[k]])),
      },
    ];
  });

  return JSON.stringify(out.slice(0, MAX_HERO_SLIDES));
}

// Chuyển danh sách vòng tròn phân loại thành JSON cho homepage_category_circles,
// hoặc "" khi tất cả các dòng đều trống (trang chủ sẽ hiển thị danh sách mặc định).
function writeCircles(rows: CircleForm[], errors: FieldErrors): string {
  const circles = rows.flatMap((raw, i) => {
    const label = raw.label.trim();
    const href = raw.href.trim();
    const image = raw.image.trim();

    if (!label && !href && !image) {
      return [];
    }

    if (!label) {
      errors[`circles.${i}.label`] = 'Nhập tên vòng';
    } else if (label.length > MAX_CIRCLE_LABEL) {
      errors[`circles.${i}.label`] = `Tối đa ${MAX_CIRCLE_LABEL} ký tự`;
    }
    if (!href || !isSafeHref(href)) {
      errors[`circles.${i}.href`] = 'Nhập link bắt đầu bằng / hoặc https://';
    }
    if (image && !isHttps(image)) {
      errors[`circles.${i}.image`] = 'Ảnh phải là link https://';
    }

    return [{ label, href, ...(image && { image }) }];
  });

  return circles.length > 0 ? JSON.stringify(circles) : '';
}

// Ghi nhóm field phẳng từ form vào object settings đầu ra (đã cắt khoảng trắng thừa).
function writeKeys<T extends Record<string, string>>(
  keys: T,
  values: Keyed<T>,
  out: Record<string, string>,
) {
  for (const [field, key] of Object.entries(keys))
    out[key] = (values[field as keyof T] ?? '').trim();
}

// Kiểm tra hợp lệ và đóng gói toàn bộ form thành payload cho PATCH /settings ({ key: value }).
// Trường bị xoá trắng được lưu thành "" (các hàm đọc coi "" là chưa thiết lập) để chủ shop có thể xoá cấu hình.
export function formToSettings(
  f: SettingsForm,
): { settings: Record<string, string>; errors: FieldErrors } {
  const settings: Record<string, string> = {};
  const errors: FieldErrors = {};

  // 1. Thanh thông báo đầu trang.
  settings[SETTING_KEYS.announcements] = JSON.stringify(
    f.announcements
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, MAX_ANNOUNCEMENTS),
  );

  // 2. Các slot banner khuyến mãi trên trang chủ.
  f.promos.forEach((raw, i) => {
    const p = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]),
    ) as PromoForm;

    const filled = [
      p.big,
      p.title,
      p.subtitle,
      p.cta,
      p.href,
      p.image,
      p.startsAt,
      p.endsAt,
    ].some(Boolean);

    if (!filled) {
      settings[promoKey(i)] = '';
      return;
    }

    if (!p.title) {
      errors[`promos.${i}.title`] = 'Nhập tiêu đề';
    }
    if (!p.href || !isSafeHref(p.href)) {
      errors[`promos.${i}.href`] = 'Nhập link bắt đầu bằng / hoặc https://';
    }
    if (p.image && !isHttps(p.image)) {
      errors[`promos.${i}.image`] = 'Ảnh phải là link https://';
    }
    if (p.startsAt && !DAY.test(p.startsAt)) {
      errors[`promos.${i}.startsAt`] = 'Ngày không hợp lệ';
    }
    if (p.endsAt && !DAY.test(p.endsAt)) {
      errors[`promos.${i}.endsAt`] = 'Ngày không hợp lệ';
    }
    if (p.startsAt && p.endsAt && p.endsAt < p.startsAt) {
      errors[`promos.${i}.endsAt`] = 'Ngày kết thúc phải sau ngày bắt đầu';
    }

    const json: Record<string, unknown> = {};
    for (const k of ['title', 'href', 'subtitle', 'cta', 'big', 'image'] as const)
      if (p[k]) {
        json[k] = p[k];
      }
    json.enabled = p.enabled;
    if (p.startsAt) {
      json.startsAt = p.startsAt;
    }
    if (p.endsAt) {
      json.endsAt = p.endsAt;
    }

    settings[promoKey(i)] = JSON.stringify(json);
  });

  // 3. Ảnh đại diện danh mục.
  settings[SETTING_KEYS.categoryImages] = JSON.stringify(
    Object.fromEntries(
      Object.entries(f.categoryImages)
        .map(([k, v]) => [k, v.trim()])
        .filter(([, v]) => v),
    ),
  );
  for (const [slug, url] of Object.entries(f.categoryImages)) {
    if (url.trim() && !isHttps(url.trim())) {
      errors[`categoryImages.${slug}`] = 'Ảnh phải là link https://';
    }
  }

  // 4. Thông tin liên hệ cửa hàng và liên kết mạng xã hội.
  writeKeys(SHOP_KEYS, f.shop, settings);
  const socialLines = f.shop.socialLinks
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (socialLines.some((l) => !isHttps(l))) {
    errors['shop.socialLinks'] = 'Mỗi dòng một link https://';
  }
  settings.shop_social_links = JSON.stringify(socialLines);

  // 5. Thông tin ngân hàng, trang nội dung Markdown, mega menu, hero slides và vòng tròn phân loại.
  writeKeys(BANK_KEYS, f.bank, settings);
  for (const page of CONTENT_PAGES)
    settings[page.key] = (f.pages[page.key] ?? '').trim();
  for (const slug of MEGA_MENU_SLUGS)
    settings[megaMenuKey(slug)] = writeMegaMenu(slug, f.megaMenus[slug], errors);

  settings[HERO_SLIDES_KEY] = writeHeroSlides(f.heroSlides, errors);
  settings[CATEGORY_CIRCLES_KEY] = writeCircles(f.circles, errors);

  return { settings, errors };
}

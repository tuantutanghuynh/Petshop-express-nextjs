// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Phân tích và lọc danh sách slide banner hero trên trang chủ (spec 2026-10-21, test/heroSlides.test.ts).
// Dữ liệu được chỉnh sửa tại /admin/cau-hinh, lưu JSON ở homepage_hero_slides và parse phía server để
// chỉ gửi các slide đang bật, có tiêu đề, còn hạn hiển thị và an toàn. Khi chưa lưu danh sách, dùng hero đơn cũ.

import { isWithinDates } from './settings';
import { imageSrc, isSafeHref } from './storefront';

// Nội dung đã chuẩn hoá của một slide hero sẵn sàng để hiển thị.
export type HeroContent = {
  badge: string;
  title: string;
  accent: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  cta2: { label: string; href: string } | null;
  image: string | null;
};

export const HERO_SLIDES_KEY = 'homepage_hero_slides';
export const MAX_HERO_SLIDES = 6;

// Giới hạn độ dài ký tự cho từng trường nội dung của slide hero.
export const HERO_LIMITS = {
  badge: 40,
  title: 80,
  accent: 80,
  subtitle: 240,
  label: 30,
} as const;

// Danh sách key cấu hình hero đơn cũ (homepage_hero_*) dùng để tương thích ngược.
export const LEGACY_HERO_KEYS = [
  'badge',
  'title',
  'accent',
  'subtitle',
  'cta_label',
  'cta_href',
  'cta2_label',
  'cta2_href',
  'image',
].map((k) => `homepage_hero_${k}`);

const MAIN_CTA = { label: 'Mua ngay', href: '/san-pham' };

type Settings = Record<string, string | undefined>;

// Tạo nội dung hero đơn theo bộ cấu hình cũ, dùng nội dung mẫu mặc định cho các trường còn trống.
export function legacyHero(s: Settings): HeroContent {
  const href = s.homepage_hero_cta_href;
  const cta2Href = s.homepage_hero_cta2_href;

  return {
    badge: s.homepage_hero_badge ?? '♥ Yêu thương & chăm sóc',
    title: s.homepage_hero_title || 'Lựa chọn tốt nhất',
    accent: s.homepage_hero_accent || 'cho bé cưng nhà bạn',
    subtitle:
      s.homepage_hero_subtitle ||
      'Thức ăn dinh dưỡng, pate, phụ kiện chất lượng và kiến thức chăm sóc chó mèo từ người nuôi thật.',
    ctaLabel: s.homepage_hero_cta_label || MAIN_CTA.label,
    ctaHref: href && isSafeHref(href) ? href : MAIN_CTA.href,
    cta2: {
      label: s.homepage_hero_cta2_label || 'Nhờ tư vấn',
      href: cta2Href && isSafeHref(cta2Href) ? cta2Href : '/tu-van-bao-gia',
    },
    image: imageSrc(s.homepage_hero_image),
  };
}

// Cắt gọn chuỗi đầu vào và giới hạn độ dài tối đa.
const text = (v: unknown, max: number) =>
  (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Kiểm tra và chuẩn hoá một nút liên kết CTA, trả về null nếu thiếu nhãn hoặc href không an toàn.
const link = (label: unknown, href: unknown) => {
  const l = text(label, HERO_LIMITS.label);
  const h = text(href, 2000);
  return l && h && isSafeHref(h) ? { label: l, href: h } : null;
};

// Đọc một mục slide thô từ JSON; bỏ qua nếu bị tắt, thiếu tiêu đề hoặc ngoài khoảng ngày hiển thị.
function readSlide(v: Record<string, unknown>, now: Date): HeroContent | null {
  const title = text(v.title, HERO_LIMITS.title);

  if (v.enabled === false || !title || !isWithinDates(v, now)) {
    return null;
  }

  const main = link(v.ctaLabel, v.ctaHref) ?? MAIN_CTA;
  const image = text(v.image, 2000);

  return {
    badge: text(v.badge, HERO_LIMITS.badge),
    title,
    accent: text(v.accent, HERO_LIMITS.accent),
    subtitle: text(v.subtitle, HERO_LIMITS.subtitle),
    ctaLabel: main.label,
    ctaHref: main.href,
    cta2: link(v.cta2Label, v.cta2Href),
    image: image.startsWith('https://') ? imageSrc(image) : null,
  };
}

// Đọc danh sách slide hiển thị từ cấu hình site, tự fallback về hero đơn nếu chưa có hoặc không còn slide hợp lệ.
export function parseHeroSlides(s: Settings, now: Date = new Date()): HeroContent[] {
  const raw = s[HERO_SLIDES_KEY];

  if (!raw) {
    return [legacyHero(s)];
  }

  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    // JSON bị lỗi thì xem như không có slide nào hiển thị được.
    value = null;
  }

  const visible = (Array.isArray(value) ? value : [])
    .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    .map((v) => readSlide(v, now))
    .filter((v): v is HeroContent => v !== null)
    .slice(0, MAX_HERO_SLIDES);

  return visible.length > 0 ? visible : [legacyHero({})];
}

// Tính chỉ số slide kế tiếp hoặc trước đó theo vòng tròn (wrap-around).
export const nextIndex = (i: number, n: number, dir: -1 | 1) => (i + dir + n) % n;

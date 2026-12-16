// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Các hàm thuần chuyển đổi dữ liệu API thành thông tin hiển thị trên trang cửa hàng (test tại test/storefront.test.ts).
// Tách khỏi React và fetch để dễ unit test và đảm bảo nguyên tắc hiển thị đúng sự thật: giảm giá thật, tồn kho thật.

import { isSameSitePath } from './safePath';
import { isWithinDates } from './settings';
import type { ProductVariant } from './types';

const VND = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

// Định dạng số tiền VND (backend luôn lưu số nguyên VND, không dùng số thập phân).
export function formatVnd(amount: number): string {
  return VND.format(amount);
}

// Tóm tắt giá và tình trạng tồn kho dùng cho thẻ sản phẩm.
export type PriceSummary = {
  price: number;
  compareAtPrice: number | null;
  discountPercent: number | null;
  hasRange: boolean;
  isOutOfStock: boolean;
};

// Tính giá đại diện của sản phẩm theo biến thể rẻ nhất và xác định hết hàng theo tồn kho khả dụng (stockQuantity - reservedQuantity, giống lúc checkout).
export function priceSummary(variants: ProductVariant[]): PriceSummary | null {
  if (variants.length === 0) {
    return null;
  }

  const cheapest = variants.reduce((min, v) => (v.price < min.price ? v : min));
  const compareAt = cheapest.compareAtPrice;
  const isDiscounted = compareAt !== null && compareAt > cheapest.price;

  return {
    price: cheapest.price,
    compareAtPrice: isDiscounted ? compareAt : null,
    discountPercent: discountPercent(cheapest.price, compareAt),
    hasRange: variants.some((v) => v.price !== cheapest.price),
    isOutOfStock: variants.every((v) => v.stockQuantity - v.reservedQuantity <= 0),
  };
}

// Tính phần trăm giảm giá làm tròn nguyên so với giá gốc; trả về null nếu không giảm thật sự hoặc làm tròn ra 0%.
export function discountPercent(price: number, compareAtPrice: number | null): number | null {
  if (compareAtPrice === null || compareAtPrice <= price) {
    return null;
  }

  const percent = Math.round((1 - price / compareAtPrice) * 100);
  return percent > 0 ? percent : null;
}

// Ngưỡng tồn kho tối đa để hiện nhãn cảnh báo "Chỉ còn N".
export const LOW_STOCK_THRESHOLD = 5;

// Thông tin tồn kho và ưu đãi của một biến thể cụ thể.
export type VariantOffer = {
  available: number;
  inStock: boolean;
  discountPercent: number | null;
  lowStock: number | null;
};

// Tính thông tin hiển thị cho một biến thể trên trang sản phẩm (tồn kho khả dụng = tồn kho trừ phần đang giữ chỗ).
export function variantOffer(v: ProductVariant): VariantOffer {
  const available = Math.max(0, v.stockQuantity - v.reservedQuantity);

  return {
    available,
    inStock: available > 0,
    discountPercent: discountPercent(v.price, v.compareAtPrice),
    lowStock: available > 0 && available <= LOW_STOCK_THRESHOLD ? available : null,
  };
}

// Dữ liệu đã hợp lệ của một banner khuyến mãi trên trang chủ.
export type Promo = {
  title: string;
  href: string;
  subtitle?: string;
  cta?: string;
  big?: string;
  image?: string;
};

// Kiểm tra đường dẫn do quản trị viên nhập: chỉ cho phép path nội bộ hoặc URL HTTPS để chặn javascript: và chuyển hướng ngoài ý muốn (lib/safePath.ts).
export function isSafeHref(href: string): boolean {
  return isSameSitePath(href) || href.startsWith('https://');
}

// Lấy chuỗi đã trim nếu không rỗng, ngược lại trả về undefined.
const optionalString = (v: unknown): string | undefined =>
  (typeof v === 'string' && v.trim() ? v.trim() : undefined);

// Phân tích JSON cấu hình banner homepage_promo_N.
// Trả về null để ẩn banner khi JSON lỗi, thiếu trường bắt buộc, đang tắt (enabled: false) hoặc ngoài khung ngày hiệu lực.
export function parsePromo(raw: string | undefined, now: Date = new Date()): Promo | null {
  if (!raw) {
    return null;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // JSON nhập tay bị lỗi trong trang quản trị -> coi như không có banner.
    return null;
  }

  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const v = value as Record<string, unknown>;
  if (v.enabled === false || !isWithinDates(v, now)) {
    return null;
  }

  const title = optionalString(v.title);
  const href = optionalString(v.href);
  if (!title || !href || !isSafeHref(href)) {
    return null;
  }

  const image = optionalString(v.image);
  const promo: Promo = { title, href };

  for (const key of ['subtitle', 'cta', 'big'] as const) {
    const s = optionalString(v[key]);
    if (s) {
      promo[key] = s;
    }
  }

  if (image && image.startsWith('https://')) {
    promo.image = image;
  }

  return promo;
}

// Tách tiêu đề hoặc chữ lớn của banner thành tối đa 2 dòng cho vừa khung thẻ; các dòng thừa sẽ gộp vào dòng thứ hai.
export function promoLines(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return lines.length <= 2 ? lines : [lines[0], lines.slice(1).join(' ')];
}

// Parse danh sách liên kết mạng xã hội từ shop_social_links (mảng JSON hoặc mỗi dòng một URL).
// Chỉ giữ URL HTTPS hợp lệ cho footer và dữ liệu Organization.sameAs.
export function parseSocialLinks(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }

  let items: unknown[];
  try {
    const parsed: unknown = JSON.parse(raw);
    items = Array.isArray(parsed) ? parsed : [];
  } catch {
    items = raw.split('\n');
  }

  return items
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('https://'));
}

// Chuẩn hóa URL ảnh cho next/image: chấp nhận ảnh Cloudinary và đường dẫn /uploads/... từ Express.
// Host lạ trả về null (hiển thị placeholder) vì next/image sẽ ném lỗi với host không khai báo trong images.remotePatterns của next.config.ts.
export function imageSrc(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }

  if (url.startsWith('/uploads/')) {
    return `${process.env.NEXT_PUBLIC_BACKEND_ORIGIN ?? ''}${url}`;
  }

  if (url.startsWith('https://res.cloudinary.com/')) {
    return url;
  }

  return null;
}

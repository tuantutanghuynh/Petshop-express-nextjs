// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Quản lý cấu hình các vòng tròn "Tìm theo phân loại" trên trang chủ.
// Dữ liệu được chỉnh sửa tại /admin/cau-hinh và lưu dạng JSON trong setting homepage_category_circles
// (xem test/settings.test.ts); nếu chủ shop chưa lưu, hệ thống hiển thị 6 vòng tròn mặc định.

import { isSafeHref } from './storefront';

export const CATEGORY_CIRCLES_KEY = 'homepage_category_circles';
export const MAX_CATEGORY_CIRCLES = 8;
export const MAX_CIRCLE_LABEL = 40;

// Cấu trúc một vòng tròn phân loại hiển thị trên trang chủ (nhãn, đường dẫn, ảnh tuỳ chọn).
export type CategoryCircle = {
  label: string;
  href: string;
  image: string | null;
};

// 6 vòng tròn mặc định dùng khi cửa hàng chưa cấu hình danh sách riêng.
export const DEFAULT_CATEGORY_CIRCLES: { label: string; href: string }[] = [
  { label: 'Mèo', href: '/danh-muc/meo' },
  { label: 'Chó', href: '/danh-muc/cho' },
  { label: 'Thức ăn', href: '/danh-muc/cho-thuc-an' },
  { label: 'Pate', href: '/danh-muc/pate-cho-meo' },
  { label: 'Phụ kiện', href: '/danh-muc/cho-phu-kien-nha' },
  { label: 'Sức khoẻ', href: '/danh-muc/cho-ve-sinh-suc-khoe' },
];

// Chuẩn hoá giá trị chuỗi, trả về rỗng nếu không phải string.
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// Chỉ chấp nhận URL ảnh dùng giao thức HTTPS.
const httpsUrl = (v: unknown) => (text(v).startsWith('https://') ? text(v) : null);

// Đọc và lọc danh sách vòng tròn phân loại từ JSON setting; nếu trống hoặc lỗi thì dùng danh sách mặc định.
// legacyImages là ảnh cũ từ homepage_category_images ({ slug: url }), vẫn dùng làm ảnh mặc định cho Chó / Mèo.
export function parseCategoryCircles(
  raw: string | undefined,
  legacyImages: Record<string, string>,
): CategoryCircle[] {
  let value: unknown;

  try {
    value = raw ? JSON.parse(raw) : undefined;
  } catch {
    // Setting bị lỗi định dạng JSON thì xem như chưa thiết lập.
    value = undefined;
  }

  // Lọc các mục hợp lệ: nhãn trong giới hạn độ dài, đường dẫn an toàn và tối đa MAX_CATEGORY_CIRCLES mục.
  const saved = (Array.isArray(value) ? value : [])
    .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    .map((v) => ({
      label: text(v.label),
      href: text(v.href),
      image: httpsUrl(v.image),
    }))
    .filter(
      (c) =>
        c.label.length > 0 &&
        c.label.length <= MAX_CIRCLE_LABEL &&
        c.href &&
        isSafeHref(c.href),
    )
    .slice(0, MAX_CATEGORY_CIRCLES);

  if (saved.length > 0) {
    return saved;
  }

  // Fallback về 6 vòng tròn mặc định, ghép thêm ảnh cũ theo slug nếu có.
  return DEFAULT_CATEGORY_CIRCLES.map((c) => ({
    ...c,
    image: legacyImages[c.href.replace('/danh-muc/', '')] ?? null,
  }));
}

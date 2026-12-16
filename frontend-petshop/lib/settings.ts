// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Đọc và phân tích các cấu hình trang chủ do quản trị viên chỉnh sửa (/admin/cau-hinh -> GET /api/v1/settings).
// Giá trị thiếu hoặc sai định dạng đều rơi về mặc định an toàn để tránh link hỏng, ảnh không phải HTTPS hay khuyến mãi quá hạn (test/settings.test.ts).

// Các khóa cấu hình trang chủ được lưu trong bảng settings.
export const SETTING_KEYS = {
  announcements: 'announcement_items',
  categoryImages: 'homepage_category_images',
  heroBadge: 'homepage_hero_badge',
  heroCta2Label: 'homepage_hero_cta2_label',
  heroCta2Href: 'homepage_hero_cta2_href',
} as const;

// Số dòng tối đa hiển thị trên thanh thông báo đầu trang.
export const MAX_ANNOUNCEMENTS = 3;

// Parse chuỗi JSON an toàn; dữ liệu lỗi định dạng được coi như chưa cấu hình.
function parseJson(raw: string | undefined): unknown {
  if (!raw) {
    return undefined;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

// Parse danh sách dòng cho thanh thông báo; trả về null nếu không có nội dung hợp lệ (UI sẽ dùng mặc định).
export function parseAnnouncements(raw: string | undefined): string[] | null {
  const value = parseJson(raw);
  if (!Array.isArray(value)) {
    return null;
  }

  const lines = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, MAX_ANNOUNCEMENTS);

  return lines.length > 0 ? lines : null;
}

// Độ lệch múi giờ Việt Nam (Asia/Ho_Chi_Minh, không có giờ mùa hè).
const VN_OFFSET_MS = 7 * 3_600_000;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// Đổi ngày "YYYY-MM-DD" sang timestamp UTC ứng với 00:00 giờ Việt Nam; trả về undefined nếu sai định dạng.
function vnDayStart(day: unknown, addDays = 0): number | undefined {
  if (typeof day !== 'string') {
    return undefined;
  }

  const m = DAY.exec(day);
  if (!m) {
    return undefined;
  }

  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays) - VN_OFFSET_MS;
}

// Kiểm tra khuyến mãi có đang trong khoảng từ 00:00 ngày startsAt đến 23:59:59 ngày endsAt (giờ VN) hay không.
// Nếu thiếu hoặc sai định dạng ở đầu nào thì đầu đó được để mở.
export function isWithinDates(
  p: { startsAt?: unknown; endsAt?: unknown },
  now: Date = new Date(),
): boolean {
  const start = vnDayStart(p.startsAt);
  const end = vnDayStart(p.endsAt, 1);
  const t = now.getTime();

  return (start === undefined || t >= start) && (end === undefined || t < end);
}

// Parse map { categorySlug: imageUrl } cho các ô ảnh danh mục trang chủ; chỉ chấp nhận slug hợp lệ và ảnh HTTPS.
export function parseCategoryImages(raw: string | undefined): Record<string, string> {
  const value = parseJson(raw);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }

  const out: Record<string, string> = {};
  for (const [slug, url] of Object.entries(value)) {
    if (
      /^[a-z0-9-]{1,80}$/.test(slug) &&
      typeof url === 'string' &&
      url.startsWith('https://')
    ) {
      out[slug] = url;
    }
  }

  return out;
}

// Chuẩn hóa cấu hình shop_zalo (số điện thoại hoặc link Zalo HTTPS) thành đường dẫn mở Zalo; trả về null nếu không hợp lệ.
export function zaloHref(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) {
    return null;
  }

  if (value.startsWith('https://')) {
    return value;
  }

  const digits = value.replace(/[\s.-]/g, '');
  return /^\+?\d{9,12}$/.test(digits) ? `https://zalo.me/${digits.replace(/^\+/, '')}` : null;
}

// Thông tin các trang nội dung Markdown do chủ shop tự soạn trong /admin/cau-hinh.
// Trang chưa có nội dung sẽ trả 404 và bị ẩn khỏi footer lẫn sitemap để không hiển thị chính sách giả.
export type ContentPage = {
  key: string;
  path: string;
  title: string;
  description: string;
};

// Cấu hình trang giới thiệu cửa hàng.
export const ABOUT_PAGE: ContentPage = {
  key: 'page_about',
  path: '/gioi-thieu',
  title: 'Giới thiệu',
  description: 'Câu chuyện và những người đứng sau Woofle & Meowcaron.',
};

// Danh sách toàn bộ trang nội dung tĩnh quản lý qua settings.
export const CONTENT_PAGES: ContentPage[] = [
  ABOUT_PAGE,
  {
    key: 'policy_giao-hang-doi-tra',
    path: '/chinh-sach/giao-hang-doi-tra',
    title: 'Giao hàng & đổi trả',
    description: 'Cách giao hàng, thời gian, phí và điều kiện đổi trả.',
  },
  {
    key: 'policy_bao-mat',
    path: '/chinh-sach/bao-mat',
    title: 'Chính sách bảo mật',
    description: 'Cách cửa hàng thu thập và bảo vệ thông tin của bạn.',
  },
];

// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 8/11] Xem: docs/REBUILD_INDEX.md
// Dịch vụ đọc nội dung công khai của cửa hàng: bài viết blog, thư viện ảnh, cài đặt chung,
// thông tin liên hệ, mega menu, tài khoản ngân hàng và các trang nội dung tĩnh.

import { apiFetch } from '../lib/apiClient';
import { bankInfo, type BankInfo } from '../lib/orders';
import {
  MEGA_MENU_SLUGS,
  megaMenuKey,
  parseMegaMenu,
  type MegaMenuExtras,
} from '../lib/megaMenu';
import {
  CONTENT_PAGES,
  SETTING_KEYS,
  parseAnnouncements,
  type ContentPage,
} from '../lib/settings';
import { parseSocialLinks } from '../lib/storefront';
import { ApiRequestError } from '../lib/apiClient';
import type {
  BlogPost,
  GalleryItem,
  PageMeta,
  SiteSettings,
} from '../lib/types';

const REVALIDATE_SECONDS = 300;
// Giới hạn pageSize tối đa phía backend cho GET /blog.
const MAX_PAGE_SIZE = 50;

// ---- [Giai đoạn 11 — Blog & Gallery Public] ----
// Lấy danh sách bài viết công khai (tối đa 50 bài).
// Được cache ISR 5 phút kèm tag để trang admin làm mới ngay khi xuất bản qua POST /api/revalidate.
export async function getPostList(): Promise<BlogPost[]> {
  const { data } = await apiFetch<BlogPost[], PageMeta>(
    `/blog?page=1&pageSize=${MAX_PAGE_SIZE}`,
    {
      next: { revalidate: REVALIDATE_SECONDS, tags: ['blog'] },
    },
  );
  return data;
}

// Lấy chi tiết một bài viết đã xuất bản, hoặc trả null nếu API báo 404.
// Mọi lỗi khác đều được ném ra thay vì trả null để tránh tạo soft 404 khi API gặp sự cố tạm thời
// (khiến công cụ tìm kiếm hiểu nhầm bài viết đã bị xóa).
export async function getPost(slug: string): Promise<BlogPost | null> {
  try {
    const { data } = await apiFetch<BlogPost>(
      `/blog/${encodeURIComponent(slug)}`,
      {
        next: {
          revalidate: REVALIDATE_SECONDS,
          tags: ['blog', `post:${slug}`],
        },
      },
    );
    return data;
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

// Số bài viết blog và ảnh thư viện mặc định trên mỗi trang.
export const BLOG_PAGE_SIZE = 12;
export const GALLERY_PAGE_SIZE = 24;

// Lấy một trang bài viết công khai, có thể lọc theo chủ đề (topic).
// Trả về null nếu slug chủ đề không tồn tại để trang đáp 404, không trả trang rỗng giả mạo chủ đề hợp lệ.
export async function getPostPage(
  page: number,
  topic?: string,
): Promise<{ posts: BlogPost[]; total: number } | null> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(BLOG_PAGE_SIZE),
  });

  if (topic) {
    params.set('categorySlug', topic);
  }

  try {
    const { data, meta } = await apiFetch<BlogPost[], PageMeta>(
      `/blog?${params}`,
      {
        next: { revalidate: REVALIDATE_SECONDS, tags: ['blog'] },
      },
    );
    return { posts: data, total: meta.total };
  } catch (err) {
    if (err instanceof ApiRequestError && err.code === 'CATEGORY_NOT_FOUND') {
      return null;
    }
    throw err;
  }
}

// Lấy một trang ảnh trong thư viện theo thứ tự sắp xếp (position) do admin cấu hình.
export async function getGalleryPage(
  page: number,
): Promise<{ items: GalleryItem[]; total: number }> {
  const { data, meta } = await apiFetch<GalleryItem[], PageMeta>(
    `/gallery?page=${page}&pageSize=${GALLERY_PAGE_SIZE}`,
    {
      next: { revalidate: REVALIDATE_SECONDS, tags: ['gallery'] },
    },
  );
  return { items: data, total: meta.total };
}

// ---- [Giai đoạn 9 — Trang chủ] Lấy bài viết mới nhất ----
// Lấy danh sách bài viết mới nhất theo số lượng giới hạn (dùng cho trang chủ / widget).
export async function getLatestPosts(limit: number): Promise<BlogPost[]> {
  const { data } = await apiFetch<BlogPost[], PageMeta>(
    `/blog?page=1&pageSize=${limit}`,
    {
      next: { revalidate: REVALIDATE_SECONDS, tags: ['blog'] },
    },
  );
  return data;
}

// ---- [Giai đoạn 7 / 11 — Sitemap bài viết] ----
// Duyệt qua toàn bộ các trang bài viết công khai để lấy slug và updatedAt cho sitemap
// (API giới hạn tối đa 50 bài/trang nên cần phân trang lặp cho tới hết).
export async function getAllPostEntries(): Promise<
  { slug: string; updatedAt: string }[]
> {
  const out: { slug: string; updatedAt: string }[] = [];

  for (let page = 1; ; page += 1) {
    const { data, meta } = await apiFetch<BlogPost[], PageMeta>(
      `/blog?page=${page}&pageSize=${MAX_PAGE_SIZE}`,
      {
        next: { revalidate: 3600, tags: ['blog'] },
      },
    );
    out.push(...data.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })));

    if (data.length === 0 || page * MAX_PAGE_SIZE >= meta.total) {
      return out;
    }
  }
}

// ---- [Giai đoạn 9 — Cấu hình động cho Layout, Header, Mega Menu & Footer] ----
// Đọc tập hợp giá trị cấu hình trang web theo danh sách khóa, có cache ISR theo tag `settings`.
export async function getSettings(keys: string[]): Promise<SiteSettings> {
  const { data } = await apiFetch<SiteSettings>(
    `/settings?keys=${keys.map(encodeURIComponent).join(',')}`,
    {
      next: { revalidate: REVALIDATE_SECONDS, tags: ['settings'] },
    },
  );
  return data;
}

// Lấy banner và danh sách thương hiệu nổi bật cho mega menu của từng nhóm thú cưng.
// Menu vẫn hoạt động bình thường khi thiếu dữ liệu này nên lỗi chỉ được ghi log và trả về object rỗng.
export async function getMegaMenus(): Promise<Record<string, MegaMenuExtras>> {
  try {
    const s = await getSettings(MEGA_MENU_SLUGS.map(megaMenuKey));
    return Object.fromEntries(
      MEGA_MENU_SLUGS.map((slug) => [
        slug,
        parseMegaMenu(s[megaMenuKey(slug)]),
      ]),
    );
  } catch (err) {
    console.error('getMegaMenus: could not load menu settings', err);
    return {};
  }
}

// Thông tin liên hệ, mạng xã hội và thanh thông báo của cửa hàng.
export type ShopInfo = {
  phone?: string;
  zalo?: string;
  email?: string;
  address?: string;
  hours?: string;
  socialLinks: string[];
  // Các dòng trên thanh thông báo cấu hình tại /admin/cau-hinh, hoặc null để dùng mặc định.
  announcements: string[] | null;
};

const SHOP_KEYS = [
  'shop_phone',
  'shop_zalo',
  'shop_email',
  'shop_address',
  'shop_hours',
  'shop_social_links',
  SETTING_KEYS.announcements,
];

// Lấy thông tin cửa hàng hiển thị ở header, footer và dữ liệu cấu trúc Organization JSON-LD.
// Vì được gọi ở root layout nên lỗi không được làm sập toàn trang: chỉ ghi log và trả dữ liệu tối thiểu.
export async function getShopInfo(): Promise<ShopInfo> {
  try {
    const s = await getSettings(SHOP_KEYS);
    return {
      phone: s.shop_phone || undefined,
      zalo: s.shop_zalo || undefined,
      email: s.shop_email || undefined,
      address: s.shop_address || undefined,
      hours: s.shop_hours || undefined,
      socialLinks: parseSocialLinks(s.shop_social_links),
      announcements: parseAnnouncements(s[SETTING_KEYS.announcements]),
    };
  } catch (err) {
    console.error('getShopInfo: could not load shop settings', err);
    return { socialLinks: [], announcements: null };
  }
}

// ---- [Giai đoạn 10 — Checkout Chuyển khoản] ----
// Lấy thông tin tài khoản chuyển khoản ngân hàng; trả về null nếu chưa cấu hình (khi đó checkout chỉ hiện COD).
// Nếu đọc cấu hình lỗi thì ghi log và xem như chưa cấu hình để tránh hiển thị sai thông tin chuyển khoản.
export async function getBankInfo(): Promise<BankInfo | null> {
  try {
    return bankInfo(
      await getSettings(['bank_name', 'bank_account', 'bank_holder']),
    );
  } catch (err) {
    console.error('getBankInfo: could not load bank settings', err);
    return null;
  }
}

// ---- [Giai đoạn 11 — Trang Giới thiệu & Chính sách do chủ shop viết] ----
// Lấy các trang nội dung do chủ shop biên soạn (CONTENT_PAGES) kèm Markdown.
// Chỉ giữ lại các trang có nội dung để dùng cho trang tĩnh, liên kết footer và sitemap.
export async function getContentPages(): Promise<
  Array<ContentPage & { markdown: string }>
> {
  try {
    const s = await getSettings(CONTENT_PAGES.map((p) => p.key));
    return CONTENT_PAGES.flatMap((p) => (
      s[p.key]?.trim() ? [{ ...p, markdown: s[p.key] }] : []
    ));
  } catch (err) {
    console.error('getContentPages: could not load page texts', err);
    return [];
  }
}

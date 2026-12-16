// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho các thành phần nền tảng SEO toàn trang (`.claude/rules/seo.md`):
 * - Mọi URL tuyệt đối phải xuất phát từ `NEXT_PUBLIC_SITE_URL` — tuyệt đối không được để lọt
 *   tên miền cũ `"miniecom-blog.vercel.app"` hay `localhost` trên môi trường production.
 * - Bản build production thiếu `NEXT_PUBLIC_SITE_URL` phải báo lỗi rõ ràng thay vì âm thầm
 *   dùng `localhost` cho thẻ canonical.
 * - `robots.txt` mở cửa cho mọi bot tìm kiếm (ADR-001), chặn các khu vực riêng tư nhưng không
 *   bao giờ chặn `/_next/` (tài nguyên bắt buộc để bot render trang).
 * - `sitemap.xml` chỉ liệt kê các trang công khai thật, dùng đúng `updatedAt` thật cho bài viết
 *   (không tự bịa thời điểm hiện tại) và bỏ trống `lastModified` với trang tĩnh.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_NAME, SITE_TAGLINE, absoluteUrl, siteUrl } from '../lib/site';
import { buildRobots } from '../lib/seo/robots';
import { buildSitemap } from '../lib/seo/sitemap';

// Khôi phục toàn bộ biến môi trường đã stub sau mỗi test
afterEach(() => vi.unstubAllEnvs());

// Nhóm test kiểm tra hằng số thương hiệu và logic đọc/chuẩn hoá URL gốc của website
describe('site', () => {
  // Theo bộ nhận diện thương hiệu v1.0 (2026-11): tên là "Woofle & Meowcaron", khẩu hiệu là "Siêu thị của chó mèo"
  // Đầu vào: hằng số SITE_NAME và SITE_TAGLINE
  // Hành động: đối chiếu trực tiếp giá trị xuất ra
  // Kết quả: khớp chính xác từng ký tự theo bộ nhận diện thương hiệu
  it('uses the exact brand name and tagline', () => {
    expect(SITE_NAME).toBe('Woofle & Meowcaron');
    expect(SITE_TAGLINE).toBe('Siêu thị của chó mèo');
  });

  // Đầu vào: NEXT_PUBLIC_SITE_URL có dấu `/` ở cuối (`https://example.vn/`)
  // Hành động: gọi siteUrl() và absoluteUrl() với đường dẫn có hoặc không có `/` ở đầu
  // Kết quả: tự động cắt `/` thừa ở cuối tên miền và ghép URL tuyệt đối không bị trùng dấu `/`
  it('reads the site URL from NEXT_PUBLIC_SITE_URL and drops a trailing slash', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://example.vn/');
    expect(siteUrl()).toBe('https://example.vn');
    expect(absoluteUrl('/kien-thuc')).toBe('https://example.vn/kien-thuc');
    expect(absoluteUrl('kien-thuc')).toBe('https://example.vn/kien-thuc');
  });

  // Đầu vào: NEXT_PUBLIC_SITE_URL trống và APP_ENV là development
  // Hành động: gọi siteUrl()
  // Kết quả: tự động dùng mặc định `http://localhost:3000` cho môi trường phát triển
  it('falls back to localhost outside production', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    vi.stubEnv('APP_ENV', 'development');
    expect(siteUrl()).toBe('http://localhost:3000');
  });

  // Đầu vào: NEXT_PUBLIC_SITE_URL trống nhưng APP_ENV là production
  // Hành động: gọi siteUrl()
  // Kết quả: ném lỗi nhắc rõ biến `NEXT_PUBLIC_SITE_URL` để chặn build sai tên miền
  it('refuses to build production URLs without NEXT_PUBLIC_SITE_URL', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    vi.stubEnv('APP_ENV', 'production');
    expect(() => siteUrl()).toThrow(/NEXT_PUBLIC_SITE_URL/);
  });

  // Đầu vào: NEXT_PUBLIC_SITE_URL thiếu giao thức http(s) (`example.vn`)
  // Hành động: gọi siteUrl()
  // Kết quả: ném lỗi nhắc rõ `NEXT_PUBLIC_SITE_URL`
  it('rejects a site URL that is not http(s)', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'example.vn');
    expect(() => siteUrl()).toThrow(/NEXT_PUBLIC_SITE_URL/);
  });
});

// Nhóm test kiểm tra cấu hình sinh file robots.txt
describe('robots', () => {
  // Chuẩn bị dữ liệu robots sinh ra cho tên miền mẫu và chuẩn hoá danh sách rules thành mảng
  const robots = buildRobots('https://example.vn');
  const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];

  // Đầu vào: cấu hình robots mặc định
  // Hành động: kiểm tra tập quy tắc rules
  // Kết quả: chỉ có 1 quy tắc áp dụng cho mọi bot (`*`) và cho phép thu thập từ `/` (ADR-001)
  it('allows every crawler, including AI search and training bots (ADR-001)', () => {
    expect(rules).toHaveLength(1);
    expect(rules[0].userAgent).toBe('*');
    expect(rules[0].allow).toBe('/');
  });

  // Đầu vào: danh sách đường dẫn bị chặn (disallow) trong robots.txt
  // Hành động: kiểm tra các đường dẫn riêng tư và tài nguyên Next.js
  // Kết quả: chặn các trang quản trị, giỏ hàng, đặt hàng, tài khoản, tìm kiếm nội bộ nhưng không chặn `/_next`
  it('hides private areas but never /_next/ (pages need it to render)', () => {
    const disallow = ([] as string[]).concat(rules[0].disallow ?? []);
    // `/tim-kiem` tạo ra vô số trang kết quả mỏng (thin pages) nên cần chặn bot thu thập theo seo.md
    for (const path of ['/admin', '/gio-hang', '/dat-hang', '/tai-khoan', '/tim-kiem'])
      expect(disallow).toContain(path);
    expect(disallow.some((p) => p.startsWith('/_next'))).toBe(false);
  });

  // Đầu vào: danh sách đường dẫn bị chặn trong robots.txt
  // Hành động: kiểm tra các trang xác nhận và huỷ đăng ký nhận bản tin
  // Kết quả: cả `/xac-nhan-dang-ky` và `/huy-dang-ky` đều bị chặn để tránh lộ token trong URL
  it('keeps the newsletter confirm / unsubscribe pages out of search (their links carry tokens)', () => {
    const disallow = ([] as string[]).concat(rules[0].disallow ?? []);
    expect(disallow).toEqual(expect.arrayContaining(['/xac-nhan-dang-ky', '/huy-dang-ky']));
  });

  // Đầu vào: kết quả buildRobots cho tên miền `https://example.vn`
  // Hành động: đọc trường `sitemap`
  // Kết quả: trỏ đúng tới `https://example.vn/sitemap.xml`
  it('points to the sitemap on the configured domain', () => {
    expect(robots.sitemap).toBe('https://example.vn/sitemap.xml');
  });
});

// Nhóm test kiểm tra hàm sinh danh sách URL cho sitemap.xml
describe('sitemap', () => {
  // Chuẩn bị 2 bài viết blog đã xuất bản cùng ngày cập nhật thật
  const posts = [
    { slug: 'tay-giun-cho-meo', updatedAt: '2026-10-12T08:00:00.000Z' },
    { slug: 've-ran-o-cho', updatedAt: '2026-10-02T08:00:00.000Z' },
  ];
  const entries = buildSitemap('https://example.vn', posts);
  const urls = entries.map((e) => e.url);

  // Đầu vào: tên miền cấu hình và danh sách bài viết công khai
  // Hành động: chạy buildSitemap và lấy danh sách URL
  // Kết quả: gồm đủ các trang tĩnh công khai + từng bài viết, không lẫn tên miền cũ hay localhost
  it('lists the public pages and every published post on the configured domain', () => {
    expect(urls).toEqual([
      'https://example.vn',
      'https://example.vn/san-pham',
      'https://example.vn/blog',
      'https://example.vn/gallery',
      'https://example.vn/lien-he',
      'https://example.vn/blog/tay-giun-cho-meo',
      'https://example.vn/blog/ve-ran-o-cho',
    ]);
    expect(urls.join(' ')).not.toMatch(/miniecom|localhost/);
  });

  // Đầu vào: các mục sitemap vừa tạo
  // Hành động: ánh xạ từng URL với trường `lastModified`
  // Kết quả: bài viết giữ đúng `updatedAt` thật, còn trang chủ và trang danh sách blog để `undefined`
  it('uses the real updatedAt for posts and no invented date for static pages', () => {
    const byUrl = Object.fromEntries(entries.map((e) => [e.url, e.lastModified]));
    expect(byUrl['https://example.vn/blog/tay-giun-cho-meo']).toBe('2026-10-12T08:00:00.000Z');
    expect(byUrl['https://example.vn']).toBeUndefined();
    expect(byUrl['https://example.vn/blog']).toBeUndefined();
  });

  // Đầu vào: danh sách URL trong sitemap
  // Hành động: kiểm tra xem có đường dẫn khu vực riêng tư nào lọt vào không
  // Kết quả: không chứa `/admin`, `/gio-hang`, `/dat-hang` hay `/tai-khoan`
  it('never lists private areas', () => {
    expect(urls.some((u) => /\/(admin|gio-hang|dat-hang|tai-khoan)/.test(u))).toBe(false);
  });

  // Đầu vào: bài viết có slug chứa khoảng trắng, dấu tiếng Việt và ký tự đặc biệt `&`
  // Hành động: chạy buildSitemap và lấy mục cuối cùng
  // Kết quả: slug được mã hoá URL (percent-encoding) an toàn
  it('encodes slugs safely', () => {
    const [entry] = buildSitemap('https://example.vn', [
      { slug: 'cho mèo & bạn', updatedAt: '2026-10-01T00:00:00.000Z' },
    ]).slice(-1);
    expect(entry.url).toBe('https://example.vn/blog/cho%20m%C3%A8o%20%26%20b%E1%BA%A1n');
  });
});

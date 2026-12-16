// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra các hàm xử lý form và danh sách bài viết blog trong trang quản trị (`/admin/posts`).
 *
 * File này đảm bảo các quy tắc phía frontend khớp với backend (`routes/blog.route.ts`, `blog.controller.ts`):
 * - Kiểm tra tính hợp lệ của tiêu đề, slug, nội dung, giới hạn ký tự và ngày xuất bản.
 * - Chuyển đổi qua lại giữa dữ liệu form (giờ Việt Nam UTC+7, chuỗi rỗng) và payload API (UTC ISO, null).
 * - Phân biệt trạng thái nháp / đã đăng / hẹn giờ và quy tắc khoá slug sau khi bài đã xuất bản.
 * - Đồng bộ trạng thái lọc tab, tìm kiếm, phân trang với URL và đường dẫn API.
 */

import { describe, expect, it } from 'vitest';
import {
  POSTS_PAGE_SIZE,
  POST_LIMITS,
  POST_STATE_LABELS,
  POST_TABS,
  canEditSlug,
  parsePostsQuery,
  postBody,
  postState,
  postToForm,
  postsAdminHref,
  postsApiPath,
  validatePostForm,
  type PostFormValues,
} from '../lib/adminPosts';
import type { BlogPost } from '../lib/types';

// Hàm tạo dữ liệu form mẫu hợp lệ ở trạng thái bản nháp, cho phép ghi đè từng trường trong mỗi test.
const form = (over: Partial<PostFormValues> = {}): PostFormValues => ({
  title: 'Bao lâu tẩy giun cho mèo?',
  slug: 'bao-lau-tay-giun-cho-meo',
  excerpt: '',
  coverImageUrl: '',
  categoryId: '',
  content: '# Nội dung',
  seoTitle: '',
  seoDescription: '',
  status: 'draft',
  publishedAt: '',
  ...over,
});

// Hàm tạo dữ liệu BlogPost mẫu (như API trả về), cho phép ghi đè các trường cần thử nghiệm.
const post = (over: Partial<BlogPost> = {}): BlogPost => ({
  id: 'p1',
  title: 'T',
  slug: 's',
  excerpt: null,
  content: 'c',
  coverImageUrl: null,
  status: 'draft',
  seoTitle: null,
  seoDescription: null,
  publishedAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

// Nhóm test kiểm tra hàm validatePostForm (kiểm duyệt dữ liệu trước khi gửi lên server).
describe('validatePostForm', () => {
  // Bối cảnh: bản nháp có đủ các trường bắt buộc và hợp lệ → gọi validatePostForm() →
  // Mong đợi: trả về object rỗng (không có lỗi).
  it('accepts a complete draft', () => {
    expect(validatePostForm(form())).toEqual({});
  });

  // Bối cảnh: bỏ trống (hoặc chỉ nhập khoảng trắng) tiêu đề, slug và nội dung → gọi validatePostForm() →
  // Mong đợi: báo lỗi đầy đủ cho cả 3 trường bắt buộc.
  it('needs a title, a slug and content', () => {
    expect(validatePostForm(form({ title: ' ', slug: '', content: '  ' }))).toEqual({
      title: 'Nhập tiêu đề',
      slug: 'Nhập đường dẫn',
      content: 'Nhập nội dung',
    });
  });

  // Bối cảnh: các slug sai định dạng URL (chữ hoa, hai gạch nối liên tiếp, gạch nối ở đầu, chữ có dấu)
  // → duyệt kiểm tra bằng validatePostForm() →
  // Mong đợi: mọi slug không hợp lệ đều bị từ chối với cùng thông báo quy ước slug.
  it('refuses a slug the URL cannot carry', () => {
    for (const slug of ['Co Dau', 'meo--con', '-meo', 'mèo']) {
      expect(validatePostForm(form({ slug })).slug, slug).toBe(
        'Chỉ dùng chữ thường không dấu, số và dấu gạch ngang',
      );
    }
  });

  // Bối cảnh: độ dài các trường đúng bằng ngưỡng tối đa và vượt quá đúng 1 ký tự → gọi validatePostForm() →
  // Mong đợi: đúng ngưỡng tối đa thì hợp lệ; vượt quá 1 ký tự thì báo lỗi giới hạn cho từng trường.
  it('allows every limit and refuses one character more', () => {
    // Kiểm tra biên trên hợp lệ: đúng bằng giới hạn cho phép
    const atMax = form({
      title: 'a'.repeat(POST_LIMITS.title),
      excerpt: 'a'.repeat(500),
      seoTitle: 'a'.repeat(70),
      seoDescription: 'a'.repeat(160),
    });
    expect(validatePostForm(atMax)).toEqual({});

    // Kiểm tra biên vượt ngưỡng (+1 ký tự ở mỗi trường)
    expect(
      validatePostForm(
        form({
          title: 'a'.repeat(201),
          excerpt: 'a'.repeat(501),
          seoTitle: 'a'.repeat(71),
          seoDescription: 'a'.repeat(161),
        }),
      ),
    ).toEqual({
      title: 'Tối đa 200 ký tự',
      excerpt: 'Tối đa 500 ký tự',
      seoTitle: 'Tối đa 70 ký tự',
      seoDescription: 'Tối đa 160 ký tự',
    });
  });

  // Bối cảnh: ngày giờ xuất bản không tồn tại (tháng 13, ngày 40, giờ 99) → gọi validatePostForm() →
  // Mong đợi: trả về lỗi 'Ngày giờ không hợp lệ' ở trường publishedAt.
  it('refuses a publish date that is not a date', () => {
    expect(validatePostForm(form({ publishedAt: '2026-13-40T99:00' })).publishedAt).toBe(
      'Ngày giờ không hợp lệ',
    );
  });
});

// Nhóm test kiểm tra chuyển đổi dữ liệu form thành body JSON gửi lên API.
describe('postBody', () => {
  // Bối cảnh: tiêu đề có khoảng trắng hai đầu, các trường tuỳ chọn để rỗng, ngày xuất bản để trống
  // → gọi postBody() →
  // Mong đợi: trim tiêu đề, chuyển các trường tuỳ chọn rỗng thành null và không đính kèm field publishedAt.
  it('trims, sends empty optional fields as null and leaves out an empty date', () => {
    expect(postBody(form({ title: ' T ', excerpt: '  ' }))).toEqual({
      title: 'T',
      slug: 'bao-lau-tay-giun-cho-meo',
      excerpt: null,
      coverImageUrl: null,
      categoryId: null,
      content: '# Nội dung',
      seoTitle: null,
      seoDescription: null,
      status: 'draft',
    });
  });

  // Bối cảnh: nhập ngày giờ xuất bản theo giờ địa phương Việt Nam (08:30 ngày 20/11) → gọi postBody() →
  // Mong đợi: đổi chính xác sang chuỗi ISO UTC (01:30Z cùng ngày, lùi 7 tiếng).
  it('reads the date as Vietnam time (UTC+7)', () => {
    expect(postBody(form({ status: 'published', publishedAt: '2026-11-20T08:30' })).publishedAt).toBe(
      '2026-11-20T01:30:00.000Z',
    );
  });
});

// Nhóm test kiểm tra nạp dữ liệu bài viết từ server vào form chỉnh sửa.
describe('postToForm', () => {
  // Bối cảnh: bài viết đã xuất bản có publishedAt dạng UTC, các trường null và object category
  // → gọi postToForm() →
  // Mong đợi: hiển thị ngày giờ theo giờ Việt Nam, đổi null thành chuỗi rỗng '' và rút lấy categoryId.
  it('shows a stored date in Vietnam time and nulls as empty fields', () => {
    const v = postToForm(
      post({
        status: 'published',
        publishedAt: '2026-11-20T01:30:00.000Z',
        category: { id: 'c1', name: 'Mèo', slug: 'meo' },
      }),
    );
    expect(v).toMatchObject({
      publishedAt: '2026-11-20T08:30',
      status: 'published',
      excerpt: '',
      categoryId: 'c1',
    });
  });

  // Bối cảnh: chuyển một mốc UTC (kể cả sát giao thừa 17:05Z = 00:05 ngày hôm sau giờ VN) sang form rồi chuyển ngược lại body
  // → gọi postBody(postToForm(...)) →
  // Mong đợi: bảo toàn nguyên vẹn mốc ISO ban đầu, không bị lệch giờ hay lệch ngày.
  it('round-trips a date through the form', () => {
    const iso = '2026-12-31T17:05:00.000Z';
    expect(
      postBody(postToForm(post({ status: 'published', publishedAt: iso }))).publishedAt,
    ).toBe(iso);
  });
});

// Nhóm test kiểm tra phân loại trạng thái hiển thị bài viết và điều kiện cho phép sửa slug.
describe('postState / canEditSlug', () => {
  // Mốc thời gian hiện tại cố định để phân biệt bài đã lên sóng và bài hẹn giờ tương lai.
  const now = new Date('2026-11-10T00:00:00.000Z');

  // Bối cảnh: bài nháp, bài published có ngày trong quá khứ, và bài published có ngày ở tương lai
  // → gọi postState() →
  // Mong đợi: phân biệt đúng 3 trạng thái 'draft', 'published', 'scheduled' khớp với bộ nhãn POST_STATE_LABELS.
  it('tells drafts, live posts and scheduled posts apart', () => {
    expect(postState(post(), now)).toBe('draft');
    expect(
      postState(post({ status: 'published', publishedAt: '2026-11-09T00:00:00.000Z' }), now),
    ).toBe('published');
    expect(
      postState(post({ status: 'published', publishedAt: '2026-11-11T00:00:00.000Z' }), now),
    ).toBe('scheduled');
    expect(Object.keys(POST_STATE_LABELS).sort()).toEqual(['draft', 'published', 'scheduled']);
  });

  // Bối cảnh: bài đang tạo mới (null), bài nháp, và bài đã đặt xuất bản (kể cả hẹn giờ)
  // → gọi canEditSlug() →
  // Mong đợi: chỉ cho sửa slug khi tạo mới hoặc đang là bản nháp; khoá slug ngay khi bài đã xuất bản để tránh gãy link SEO.
  it('locks the slug once the post is published, scheduled included', () => {
    expect(canEditSlug(null)).toBe(true);
    expect(canEditSlug(post())).toBe(true);
    expect(
      canEditSlug(post({ status: 'published', publishedAt: '2026-11-11T00:00:00.000Z' })),
    ).toBe(false);
  });
});

// Nhóm test kiểm tra đọc/ghi URL bộ lọc và tạo đường dẫn API cho danh sách bài viết.
describe('post list URLs', () => {
  // Bối cảnh: URL có tham số hợp lệ hoặc chứa tab lạ / page = 0 → gọi parsePostsQuery() →
  // Mong đợi: đọc và trim từ khoá hợp lệ, còn giá trị sai thì tự động về mặc định { tab: 'all', q: '', page: 1 }.
  it('reads tab, search and page, falling back to the defaults', () => {
    expect(parsePostsQuery(new URLSearchParams('tab=draft&q=%20giun%20&page=2'))).toEqual({
      tab: 'draft',
      q: 'giun',
      page: 2,
    });
    expect(parsePostsQuery(new URLSearchParams('tab=nope&page=0'))).toEqual({
      tab: 'all',
      q: '',
      page: 1,
    });
  });

  // Bối cảnh: trạng thái mặc định và trạng thái có lọc tab + từ khoá tiếng Việt + trang 3 → gọi postsAdminHref() →
  // Mong đợi: bỏ tham số mặc định cho URL gọn và encode đúng ký tự tiếng Việt trong query string.
  it('leaves defaults out of the address', () => {
    expect(postsAdminHref({ tab: 'all', q: '', page: 1 })).toBe('/admin/posts');
    expect(postsAdminHref({ tab: 'scheduled', q: 'mèo', page: 3 })).toBe(
      '/admin/posts?tab=scheduled&q=m%C3%A8o&page=3',
    );
  });

  // Bối cảnh: tìm kiếm chỉ 1 ký tự (không gửi lên API) và tìm kiếm từ 2 ký tự kèm tab 'published'
  // → gọi postsApiPath() →
  // Mong đợi: chỉ đính kèm status và search khi hợp lệ, luôn phân trang theo POSTS_PAGE_SIZE (20),
  // và kiểm tra thứ tự các tab trong POST_TABS.
  it('asks the API for the tab status, a search from 2 characters, 20 a page', () => {
    expect(postsApiPath({ tab: 'all', q: 'a', page: 1 })).toBe(
      `/blog/admin/list?page=1&pageSize=${POSTS_PAGE_SIZE}`,
    );
    expect(postsApiPath({ tab: 'published', q: 'giun', page: 2 })).toBe(
      `/blog/admin/list?page=2&pageSize=${POSTS_PAGE_SIZE}&status=published&search=giun`,
    );
    expect(POST_TABS.map((t) => t.key)).toEqual(['all', 'draft', 'published', 'scheduled']);
  });
});

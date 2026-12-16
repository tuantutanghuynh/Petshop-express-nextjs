// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Tiện ích đăng ký nhận bản tin (newsletter) và quản lý bộ lọc URL/API
// cho trang quản trị danh sách người đăng ký tại /admin/dang-ky-nhan-tin.

import { emailError, type FieldErrors } from './forms';

// Nội dung hiển thị dưới form đăng ký ở footer.
// Lưu ý: Backend lưu riêng một bản sao làm bằng chứng đồng ý tại
// backend/constants/newsletter.ts (NEWSLETTER_CONSENT_TEXT) — cần cập nhật đồng thời cả hai nơi.
export const NEWSLETTER_CONSENT_TEXT =
  'Bằng việc đăng ký, bạn đồng ý nhận email mẹo chăm sóc và ưu đãi từ Woofle & Meowcaron. Huỷ bất cứ lúc nào.';

// Kiểm tra hợp lệ dữ liệu form đăng ký nhận bản tin.
export function validateNewsletter(v: { email: string }): FieldErrors {
  const email = emailError(v.email);
  return email ? { email } : {};
}

// Payload gửi qua BFF khi đăng ký: chỉ chuyển đúng các trường backend cần.
// Việc người dùng gửi form có hiển thị câu xác nhận đồng nghĩa với việc đã đồng ý (consent: true).
export const subscribeBody = (b: Record<string, unknown>) => ({
  email: b.email,
  consent: true as const,
});

// Payload chỉ gồm token dùng cho các thao tác xác nhận hoặc huỷ đăng ký qua BFF.
export const tokenBody = (b: Record<string, unknown>) => ({ token: b.token });

// Cấu hình các tab trạng thái trên trang quản trị /admin/dang-ky-nhan-tin.
export const NEWSLETTER_TABS = [
  { key: 'confirmed', label: 'Đã xác nhận', status: 'CONFIRMED' },
  { key: 'pending', label: 'Chờ xác nhận', status: 'PENDING' },
  { key: 'unsubscribed', label: 'Đã huỷ', status: 'UNSUBSCRIBED' },
  { key: 'all', label: 'Tất cả', status: null },
] as const;

export type NewsletterTab = (typeof NEWSLETTER_TABS)[number]['key'];

export type NewsletterQuery = {
  tab: NewsletterTab;
  q: string;
  page: number;
};

export const NEWSLETTER_PAGE_SIZE = 20;
const BASE = '/admin/dang-ky-nhan-tin';

// Đọc và chuẩn hoá tham số truy vấn (tab, từ khoá tìm kiếm, số trang) từ URL.
export function parseNewsletterQuery(sp: URLSearchParams): NewsletterQuery {
  const page = Number(sp.get('page'));

  return {
    tab: NEWSLETTER_TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'confirmed',
    q: (sp.get('q') ?? '').trim().slice(0, 100),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

// Tạo đường dẫn URL cho trang quản trị dựa trên bộ lọc hiện tại (bỏ các giá trị mặc định).
export function newsletterHref(s: Partial<NewsletterQuery>): string {
  const p = new URLSearchParams();

  if (s.tab && s.tab !== 'confirmed') {
    p.set('tab', s.tab);
  }
  if (s.q) {
    p.set('q', s.q);
  }
  if (s.page && s.page > 1) {
    p.set('page', String(s.page));
  }

  const qs = p.toString();
  return qs ? `${BASE}?${qs}` : BASE;
}

// Tạo đường dẫn gọi API lấy danh sách người đăng ký nhận bản tin theo bộ lọc.
export function newsletterApiPath(s: NewsletterQuery): string {
  const p = new URLSearchParams({
    page: String(s.page),
    pageSize: String(NEWSLETTER_PAGE_SIZE),
  });

  const status = NEWSLETTER_TABS.find((t) => t.key === s.tab)?.status;
  if (status) {
    p.set('status', status);
  }
  if (s.q.length >= 2) {
    p.set('q', s.q);
  }

  return `/newsletter/subscribers?${p}`;
}

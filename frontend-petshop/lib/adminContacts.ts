// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Quy tắc bộ lọc, phân trang và tạo đường dẫn cho trang quản lý tin nhắn liên hệ (/admin/lien-he).

// Danh sách tab lọc trạng thái đã đọc / chưa đọc của tin nhắn liên hệ.
export const CONTACT_TABS = [
  { key: 'unread', label: 'Chưa đọc', isRead: 'false' },
  { key: 'read', label: 'Đã đọc', isRead: 'true' },
  { key: 'all', label: 'Tất cả', isRead: null },
] as const;

export type ContactTab = (typeof CONTACT_TABS)[number]['key'];

export type ContactsQuery = {
  tab: ContactTab;
  page: number;
};

export const CONTACTS_PAGE_SIZE = 20;

const BASE = '/admin/lien-he';

// Đọc trạng thái tab và số trang từ query trên URL, tự động chuẩn hóa về giá trị hợp lệ.
export function parseContactsQuery(sp: URLSearchParams): ContactsQuery {
  const page = Number(sp.get('page'));
  return {
    tab: CONTACT_TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'unread',
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

// Tạo URL cho trang /admin/lien-he, lược bỏ các tham số mặc định (tab unread, trang 1).
export function contactsHref(s: Partial<ContactsQuery>): string {
  const p = new URLSearchParams();
  if (s.tab && s.tab !== 'unread') {
    p.set('tab', s.tab);
  }
  if (s.page && s.page > 1) {
    p.set('page', String(s.page));
  }

  const qs = p.toString();
  return qs ? `${BASE}?${qs}` : BASE;
}

// Tạo đường dẫn API gọi danh sách liên hệ admin tương ứng với bộ lọc hiện tại.
export function contactsApiPath(s: ContactsQuery): string {
  const p = new URLSearchParams({
    page: String(s.page),
    pageSize: String(CONTACTS_PAGE_SIZE),
  });
  const isRead = CONTACT_TABS.find((t) => t.key === s.tab)?.isRead;
  if (isRead) {
    p.set('isRead', isRead);
  }

  return `/contact/admin/list?${p}`;
}

// Tạo link mailto để chủ shop mở ứng dụng email cá nhân trả lời khách (website không gửi mail trực tiếp).
export function mailtoHref(email: string, subject: string | null): string {
  return `mailto:${email}?subject=${encodeURIComponent(`Re: ${subject?.trim() || 'Liên hệ từ website'}`)}`;
}

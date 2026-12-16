// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang quản lý tin nhắn liên hệ trong khu vực quản trị.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ContactsManager } from '../../../components/admin/contacts/ContactsManager';

export const metadata: Metadata = {
  title: 'Tin nhắn liên hệ',
};

// Trang danh sách tin nhắn liên hệ; bọc Suspense vì useSearchParams cần ranh giới Suspense
// cho static shell (Next 16).
export default function AdminContactsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Đang tải tin nhắn"
          className="h-60 animate-pulse rounded-card bg-surface"
        />
      }
    >
      <ContactsManager />
    </Suspense>
  );
}

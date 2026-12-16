'use client';

// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Error boundary cấp cửa hàng: hiển thị thông báo lỗi khi một trang gặp sự cố nhưng vẫn giữ nguyên header và footer của layout.
import { useEffect } from 'react';
import { ErrorNotice } from '../components/ui/ErrorNotice';

// Bắt lỗi render của các trang storefront, ghi log lỗi và cung cấp nút thử lại hoặc về trang chủ.
export default function StoreError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  // Ghi lại chi tiết lỗi vào console phía trình duyệt để tiện theo dõi.
  useEffect(() => console.error(error), [error]);

  return (
    <main id="main">
      <ErrorNotice digest={error.digest} retry={retry} homeHref="/" />
    </main>
  );
}

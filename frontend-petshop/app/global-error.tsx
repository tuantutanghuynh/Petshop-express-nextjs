'use client';

// Error boundary toàn cục: thay thế toàn bộ tài liệu HTML khi chính root layout gặp lỗi.
import { ErrorNotice } from '../components/ui/ErrorNotice';
import './globals.css';

// Render lại đầy đủ thẻ html/body cùng thông báo lỗi và nút thử lại khi layout gốc không thể tải.
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="vi">
      <body>
        <title>Trang đang gặp sự cố</title>
        <main id="main">
          <ErrorNotice digest={error.digest} retry={retry} homeHref="/" />
        </main>
      </body>
    </html>
  );
}

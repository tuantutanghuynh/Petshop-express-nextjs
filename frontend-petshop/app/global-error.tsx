'use client';

import { ErrorNotice } from '../components/ui/ErrorNotice';
import './globals.css';

// The layout itself failed, so this replaces the whole document.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="vi">
      <body>
        <title>Trang đang gặp sự cố</title>
        <main id="main"><ErrorNotice digest={error.digest} retry={retry} homeHref="/" /></main>
      </body>
    </html>
  );
}

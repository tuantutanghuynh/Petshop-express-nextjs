'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Error boundary của khu vực quản trị, hiển thị lỗi nhưng vẫn giữ nguyên menu điều hướng.
import { useEffect } from 'react';
import { ErrorNotice } from '../../components/ui/ErrorNotice';

// Bắt lỗi khi tải trang admin, ghi log ra console và hiển thị giao diện cho phép thử lại.
export default function AdminError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => console.error(error), [error]);

  return <ErrorNotice digest={error.digest} retry={retry} homeHref="/admin" />;
}

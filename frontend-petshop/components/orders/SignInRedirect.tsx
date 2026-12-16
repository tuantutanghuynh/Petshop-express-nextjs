'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Tự động chuyển hướng người dùng sang trang đăng nhập khi phiên truy cập đã hết hạn.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { loginRedirectPath } from '../../lib/bff/privatePaths';

// Được gọi khi cookie phiên vẫn còn (nên proxy.ts cho yêu cầu đi qua) nhưng phiên thực tế đã chết.
// Dùng replace() thay vì push() để người dùng bấm Back không quay lại trang lại tiếp tục redirect.
export function SignInRedirect({ next }: { next: string }) {
  const router = useRouter();
  const href = loginRedirectPath(next);

  useEffect(() => router.replace(href), [router, href]);

  return (
    <p role="status">
      Đang chuyển tới trang đăng nhập…{' '}
      <Link href={href} className="font-bold text-brand-deep underline">
        Đăng nhập
      </Link>
    </p>
  );
}

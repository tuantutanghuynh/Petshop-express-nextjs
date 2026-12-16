'use client';

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Khung bao giao diện storefront (header, footer, bottomNav và CartProvider) cho mọi trang ngoài /admin.
// Header và footer vẫn là Server Component được truyền sẵn qua props; wrapper client này chỉ quyết định có hiển thị hay không.

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { CartProvider } from '../cart/CartProvider';

type Props = {
  header: ReactNode;
  footer: ReactNode;
  bottomNav: ReactNode;
  children: ReactNode;
};

// Bọc giao diện cửa hàng cho khách; riêng đường dẫn /admin dùng shell riêng nên trả thẳng children.
// (Có thể dùng route group như app/(store)/ để tránh kiểm tra phía client, nhưng sẽ phải di chuyển
// các thư mục blog và gallery hiện có — để dành cho một thay đổi riêng đã được duyệt.)
export function StoreChrome({ header, footer, bottomNav, children }: Props) {
  const isAdmin = usePathname().startsWith('/admin');
  if (isAdmin) {
    return <>{children}</>;
  }

  // CartProvider chỉ dùng cho storefront vì khu vực quản trị không bao giờ tải giỏ hàng khách hàng.
  return (
    <CartProvider>
      {header}
      {/* Khoảng đệm đáy giúp nội dung cuối trang không bị thanh tab cố định trên điện thoại che mất. */}
      <div className="pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0">
        {children}
        {footer}
      </div>
      {bottomNav}
    </CartProvider>
  );
}

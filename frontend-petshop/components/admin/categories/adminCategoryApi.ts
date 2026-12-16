// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 1/2] Xem: docs/REBUILD_INDEX.md
// Các hàm gọi API quản trị danh mục và làm mới cache storefront sau khi dữ liệu thay đổi.

import { authFetch } from '../../../lib/adminAuth';
import { revalidateStorefront } from '../../../lib/adminRevalidate';
import { BRAND_SLUG } from '../../../lib/site';
import type { ApiEnvelope } from '../../../lib/types';

// Gọi API danh mục kèm header X-Brand-Slug để backend giới hạn mọi thao tác trong cây danh mục của cửa hàng này.
export function categoryApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiEnvelope<T>> {
  return authFetch<T>(`/categories${path}`, {
    ...init,
    headers: { 'X-Brand-Slug': BRAND_SLUG },
  });
}

// Làm mới cache danh mục và sản phẩm vì menu, trang danh mục, breadcrumb và sitemap đều đọc dữ liệu danh mục.
export const refreshStorefront = () =>
  revalidateStorefront(['categories', 'products']);

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích gọi API quản trị sản phẩm và làm mới cache phía trang bán hàng.

import { authFetch } from '../../../lib/adminAuth';
import { revalidateStorefront } from '../../../lib/adminRevalidate';
import { BRAND_SLUG } from '../../../lib/site';
import type { ApiEnvelope } from '../../../lib/types';

// Mọi yêu cầu quản trị sản phẩm đều gửi kèm X-Brand-Slug để backend trả 404 cho dữ liệu ngoài shop này.
export function productApi<T>(path: string, init: RequestInit = {}): Promise<ApiEnvelope<T>> {
  return authFetch<T>(`/products${path}`, {
    ...init,
    headers: { 'X-Brand-Slug': BRAND_SLUG },
  });
}

// Tạo tuỳ chọn RequestInit chứa body JSON cho các yêu cầu POST, PATCH, PUT.
export const jsonBody = (method: 'POST' | 'PATCH' | 'PUT', body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

// Làm mới cache trang sản phẩm, danh mục và trang chủ (sản phẩm nổi bật) sau khi thay đổi dữ liệu.
export const refreshProducts = () => revalidateStorefront(['products', 'categories']);

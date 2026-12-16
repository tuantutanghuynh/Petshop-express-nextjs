'use client';

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Hook tải danh sách danh mục của shop và các thuộc tính kỹ thuật tương ứng theo từng danh mục.

import { useEffect, useState } from 'react';
import { authFetch } from '../../../lib/adminAuth';
import { categoryPathOptions } from '../../../lib/adminProducts';
import { BRAND_SLUG } from '../../../lib/site';
import type { AdminCategory, Category } from '../../../lib/types';
import { categoryApi } from '../categories/adminCategoryApi';
import type { AttributeDef } from './AttributeFields';

export type CategoryData = {
  options: { id: string; slug: string; label: string }[];
  attributesById: Record<string, AttributeDef[]>;
};

// Tải song song danh mục nội bộ của shop (cho ô chọn) và danh mục công khai (nơi chứa định nghĩa
// thuộc tính kỹ thuật). Trả về null khi đang tải hoặc khi một trong hai yêu cầu bị lỗi.
async function load(): Promise<CategoryData | null> {
  const [admin, all] = await Promise.all([
    categoryApi<AdminCategory[]>('/admin/list'),
    authFetch<(Category & { attributes?: AttributeDef[] })[]>('/categories'),
  ]);
  if (!admin.data || !all.data) {
    return null;
  }
  const attributesById = Object.fromEntries(all.data.map((c) => [c.id, c.attributes ?? []]));
  return {
    options: categoryPathOptions(admin.data, BRAND_SLUG),
    attributesById,
  };
}

// Trả về dữ liệu danh mục và thuộc tính đã nạp, hoặc null khi chưa tải xong / tải thất bại.
export function useCategoryData(): CategoryData | null {
  const [data, setData] = useState<CategoryData | null>(null);

  // Dùng cờ active để tránh cập nhật state sau khi component đã unmount.
  useEffect(() => {
    let active = true;
    load().then((next) => active && setData(next));
    return () => {
      active = false;
    };
  }, []);

  return data;
}

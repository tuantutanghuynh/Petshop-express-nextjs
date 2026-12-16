// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Logic cho khối "Thường mua kèm" trên trang chi tiết sản phẩm (ADR-026, test/bundle.test.ts).
// Mỗi sản phẩm giữ nguyên giá bán lẻ, không có giảm giá combo nên tổng tiền là tổng giá các món chọn.

import { variantOffer } from './storefront';
import type { ProductVariant } from './types';

// Trạng thái một dòng sản phẩm trong khối mua kèm (gồm biến thể đang chọn và cờ tích chọn).
export type BundleLine = {
  key: string;
  name: string;
  variants: ProductVariant[];
  variantId: string | null;
  checked: boolean;
};

// Chọn biến thể rẻ nhất hiện có thể bán (tồn kho trừ phần đã giữ chỗ), hoặc null nếu đều hết hàng.
export function defaultVariantId(variants: ProductVariant[]): string | null {
  const sellable = variants
    .filter((v) => variantOffer(v).inStock)
    .sort((a, b) => a.price - b.price);
  return sellable[0]?.id ?? null;
}

// Tính tập món hợp lệ sẽ được thêm vào giỏ khi bấm nút: các dòng đã tích chọn, có biến thể và còn hàng.
export function bundleSelection(
  lines: BundleLine[],
): { count: number; total: number; variantIds: string[] } {
  const chosen = lines.flatMap((l) => {
    if (!l.checked || !l.variantId) {
      return [];
    }
    const v = l.variants.find((x) => x.id === l.variantId);
    return v && variantOffer(v).inStock ? [v] : [];
  });

  return {
    count: chosen.length,
    total: chosen.reduce((sum, v) => sum + v.price, 0),
    variantIds: chosen.map((v) => v.id),
  };
}

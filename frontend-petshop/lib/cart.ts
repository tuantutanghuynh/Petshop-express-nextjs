// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích thuần phục vụ hiển thị giỏ hàng (unit test tại test/cart.test.ts).
// Backend là nguồn dữ liệu chuẩn cho giá, tồn kho và cảnh báo; các hàm này chỉ chuyển đổi dữ liệu cho UI.

// Giới hạn số lượng tối đa trên mỗi dòng giỏ hàng, khớp quy định phía backend (routes/cart.route.ts).
export const MAX_LINE_QUANTITY = 99;

// Tính tổng số lượng sản phẩm hiện có trong giỏ hàng.
export function cartCount(cart: { items: { quantity: number }[] } | null): number {
  return cart ? cart.items.reduce((sum, i) => sum + i.quantity, 0) : 0;
}

// Chuyển mã cảnh báo tồn kho từ backend thành thông báo tiếng Việt theo thứ tự mức độ nghiêm trọng.
export function lineIssue(line: {
  warnings: string[];
  available: number;
  quantity: number;
}): string | null {
  if (line.warnings.includes('UNAVAILABLE')) {
    return 'Sản phẩm này không còn bán — vui lòng xoá khỏi giỏ.';
  }
  if (line.warnings.includes('OUT_OF_STOCK')) {
    return 'Sản phẩm đã hết hàng — vui lòng xoá khỏi giỏ.';
  }
  if (line.warnings.includes('INSUFFICIENT_STOCK')) {
    return `Chỉ còn ${line.available} sản phẩm — giảm số lượng để đặt hàng.`;
  }
  return null;
}

// Giới hạn số lượng tối đa người dùng có thể chọn (nằm trong khoảng [1, min(99, tồn kho)]).
export function maxQuantity(available: number): number {
  return Math.max(1, Math.min(MAX_LINE_QUANTITY, available));
}

// Kiểm tra định dạng ID dòng giỏ hàng (UUID/chuỗi an toàn) trước khi ghép vào đường dẫn gọi backend.
export function isCartItemId(id: string): boolean {
  return /^[A-Za-z0-9-]{1,64}$/.test(id);
}

// Lấy nhãn hiển thị của biến thể sản phẩm, ưu tiên thuộc tính `label` và fallback về mã SKU.
export function variantLabel(variant: {
  sku: string;
  variantAttributes: Record<string, unknown>;
}): string {
  const label = variant.variantAttributes.label;
  return typeof label === 'string' && label.trim() ? label : variant.sku;
}

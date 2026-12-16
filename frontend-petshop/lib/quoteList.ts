// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Quản lý danh sách sản phẩm "Nhờ tư vấn" lưu trong sessionStorage phía trình duyệt
// và tạo dữ liệu điền sẵn thông tin liên hệ cho khách hàng đã đăng nhập.
// Lưu ý: Backend luôn tự tra lại tên, giá và giới hạn số lượng; module này chỉ giữ danh sách gọn gàng trên client.

import type { Customer, ShippingAddress } from './types';

export type QuoteItem = {
  variantId: string;
  productName: string;
  label: string;
  price: number;
  slug: string;
  quantity: number;
};

// Giới hạn tối đa số mặt hàng mỗi yêu cầu tư vấn (khớp giới hạn phía backend)
export const MAX_QUOTE_ITEMS = 50;
const KEY = 'quote-list';

// Giới hạn số lượng mỗi sản phẩm trong khoảng [1, 99]
const clamp = (n: number) => Math.min(99, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

// Kiểm tra một phần tử đọc từ storage có đúng cấu trúc QuoteItem tối thiểu hay không.
function isItem(v: unknown): v is QuoteItem {
  const i = v as QuoteItem;
  return typeof i === 'object' &&
    i !== null &&
    typeof i.variantId === 'string' &&
    typeof i.productName === 'string' &&
    typeof i.slug === 'string' &&
    typeof i.price === 'number';
}

// Đọc danh sách sản phẩm nhờ tư vấn từ sessionStorage, lọc bỏ dữ liệu hỏng và chuẩn hoá số lượng.
export function readQuote(): QuoteItem[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed
          .filter(isItem)
          .map((i) => ({ ...i, label: i.label ?? '', quantity: clamp(i.quantity) }))
      : [];
  } catch {
    // Storage không đọc được (chế độ ẩn danh, dữ liệu lỗi) thì coi như danh sách rỗng
    return [];
  }
}

// Ghi danh sách sản phẩm vào sessionStorage (cắt theo giới hạn MAX_QUOTE_ITEMS).
function write(items: QuoteItem[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX_QUOTE_ITEMS)));
  } catch {
    // Bỏ qua khi trình duyệt chặn ghi storage; danh sách chỉ không được lưu giữa các trang
  }
}

// Thêm sản phẩm vào danh sách tư vấn (cộng dồn số lượng nếu biến thể đã có).
export function addToQuote(item: QuoteItem): void {
  const items = readQuote();
  const existing = items.find((i) => i.variantId === item.variantId);

  if (existing) {
    existing.quantity = clamp(existing.quantity + item.quantity);
  } else if (items.length < MAX_QUOTE_ITEMS) {
    items.push({ ...item, quantity: clamp(item.quantity) });
  }

  write(items);
}

// Cập nhật số lượng cho một biến thể trong danh sách tư vấn.
export function setQuoteQuantity(variantId: string, quantity: number): void {
  write(
    readQuote().map((i) => (i.variantId === variantId ? { ...i, quantity: clamp(quantity) } : i)),
  );
}

// Xoá một biến thể khỏi danh sách tư vấn.
export function removeFromQuote(variantId: string): void {
  write(readQuote().filter((i) => i.variantId !== variantId));
}

// Xoá toàn bộ danh sách sản phẩm nhờ tư vấn.
export function clearQuote(): void {
  write([]);
}

export type QuotePrefill = {
  customerName: string;
  email: string;
  phone: string;
  address: string;
};

// Tạo dữ liệu điền sẵn thông tin liên hệ cho khách hàng đã đăng nhập.
// Tài khoản chỉ lưu tên và email; số điện thoại và địa chỉ được lấy từ địa chỉ giao hàng của đơn gần nhất nếu có.
export function quotePrefill(me: Customer, lastAddress: ShippingAddress | null): QuotePrefill {
  return {
    customerName: me.fullName?.trim() || lastAddress?.fullName.trim() || '',
    email: me.email,
    phone: lastAddress?.phone ?? '',
    address: lastAddress
      ? [lastAddress.addressLine, lastAddress.city]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ')
      : '',
  };
}

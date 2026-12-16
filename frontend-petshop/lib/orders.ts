// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Các hàm tiện ích thuần cho đơn hàng: kiểm tra form thanh toán, tạo khoá chống trùng đơn,
// kiểm tra mã đơn, lấy thông tin chuyển khoản và định dạng trạng thái đơn hàng.

import type { FieldErrors } from './forms';

export type CheckoutForm = {
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
  note: string;
};

// Khớp giới hạn phía backend: body('note').isLength({ max: 500 })
const NOTE_MAX = 500;

// Số điện thoại di động / máy bàn Việt Nam sau khi bỏ khoảng trắng, dấu chấm và gạch ngang:
// dạng 0xxxxxxxxx hoặc +84xxxxxxxxx.
const PHONE = /^(?:\+?84|0)\d{9,10}$/;

// Kiểm tra dữ liệu form thanh toán.
// Khoá lỗi dùng đúng path của backend ("shippingAddress.phone") để lỗi 422 trả về khớp cùng ô nhập.
export function validateCheckout(v: CheckoutForm): FieldErrors {
  const errors: FieldErrors = {};

  if (!v.fullName.trim()) {
    errors['shippingAddress.fullName'] = 'Nhập họ tên người nhận';
  }

  const phone = v.phone.replace(/[\s.-]/g, '');
  if (!phone) {
    errors['shippingAddress.phone'] = 'Nhập số điện thoại';
  } else if (!PHONE.test(phone)) {
    errors['shippingAddress.phone'] = 'Số điện thoại không hợp lệ';
  }

  if (!v.addressLine.trim()) {
    errors['shippingAddress.addressLine'] = 'Nhập địa chỉ';
  }
  if (!v.city.trim()) {
    errors['shippingAddress.city'] = 'Nhập tỉnh / thành phố';
  }
  if (v.note.length > NOTE_MAX) {
    errors.note = `Ghi chú tối đa ${NOTE_MAX} ký tự`;
  }

  return errors;
}

// Tạo idempotency key cho mỗi lượt thanh toán khi mở trang checkout.
// Nếu người dùng bấm đúp hoặc gửi lại sau khi rớt mạng, backend nhận cùng khoá này và trả lại đơn đầu tiên
// thay vì tạo đơn trùng (backend: Order.idempotencyKey).
export function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  // Fallback sang 16 byte ngẫu nhiên khi crypto.randomUUID không có (HTTP thường hoặc trình duyệt cũ)
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Kiểm tra định dạng mã đơn hàng (ví dụ: NP-261016-K3F9A2) để từ chối chuỗi lạ trước khi đưa vào URL backend.
export function isOrderCode(code: string): boolean {
  return /^[A-Za-z0-9-]{1,40}$/.test(code);
}

export type BankInfo = {
  name: string;
  account: string;
  holder: string;
};

// Trích xuất thông tin chuyển khoản ngân hàng từ cấu hình cửa hàng.
// Chỉ hiển thị phương thức chuyển khoản khi điền đủ cả 3 thông tin để tránh nhận đơn mà khách không biết chuyển vào đâu.
export function bankInfo(settings: Record<string, string | undefined>): BankInfo | null {
  const name = settings.bank_name?.trim();
  const account = settings.bank_account?.trim();
  const holder = settings.bank_holder?.trim();

  return name && account && holder ? { name, account, holder } : null;
}

export type StatusTone = 'wait' | 'ok' | 'done' | 'off';

// Chi tiết trạng thái tiền cho đơn đã huỷ (nếu có phát sinh thanh toán).
const CANCELLED: Record<string, { label: string; tone: StatusTone }> = {
  EXPIRED: { label: 'Đã huỷ · chưa thanh toán', tone: 'off' },
  REFUND_PENDING: { label: 'Đã huỷ · chờ hoàn tiền', tone: 'wait' },
  REFUNDED: { label: 'Đã huỷ · đã hoàn tiền', tone: 'off' },
};

// Trả về nhãn hiển thị tiếng Việt và tông màu tương ứng với trạng thái đơn hàng và thanh toán.
export function orderStatusLabel(o: {
  orderStatus: string;
  paymentStatus: string;
}): { label: string; tone: StatusTone } {
  switch (o.orderStatus) {
    case 'PENDING_PAYMENT':
      return { label: 'Chờ chuyển khoản', tone: 'wait' };
    case 'CONFIRMED':
      return { label: 'Đã xác nhận', tone: 'ok' };
    case 'PROCESSING':
      return { label: 'Đang giao', tone: 'ok' };
    case 'COMPLETED':
      return { label: 'Hoàn tất', tone: 'done' };
    case 'CANCELLED':
      return CANCELLED[o.paymentStatus] ?? { label: 'Đã huỷ', tone: 'off' };
    default:
      return { label: o.orderStatus, tone: 'ok' };
  }
}

// Tính số giờ nguyên còn lại để thanh toán (làm tròn lên để chỉ hiện 0 khi thời hạn giữ đơn thực sự kết thúc).
export function hoursLeft(expiresAt: string | null, now: Date = new Date()): number | null {
  if (!expiresAt) {
    return null;
  }

  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 3_600_000));
}

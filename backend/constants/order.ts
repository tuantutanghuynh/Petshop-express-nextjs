// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 1/6] Xem: docs/REBUILD_INDEX.md
// Định nghĩa các hằng số trạng thái đơn hàng, phương thức/trạng thái thanh toán,
// luật chuyển trạng thái và tham số dọn đơn quá hạn.
// Vì các cột trong DB là String thường (không dùng Prisma enum), mọi kiểm tra và cập nhật phải đi qua đây.

// Trạng thái đơn hàng — dùng chữ HOA theo quy ước state machine (bảng mới, không vướng dữ liệu cũ
// như Product hay BlogPost vốn giữ chữ thường để khỏi phải migrate).
export const ORDER_STATUS = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  CONFIRMED: 'CONFIRMED',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

// Phương thức thanh toán được hỗ trợ.
export const PAYMENT_METHOD = {
  BANK_TRANSFER: 'BANK_TRANSFER', // Giữ tồn kho và chờ khách chuyển khoản
  COD: 'COD', // Trừ tồn kho ngay, đơn vị vận chuyển thu tiền mặt khi giao
  VNPAY: 'VNPAY', // Dự phòng cho tích hợp cổng thanh toán trực tuyến
} as const;

export type PaymentMethod = (typeof PAYMENT_METHOD)[keyof typeof PAYMENT_METHOD];

// Trạng thái thanh toán gắn với từng đơn hàng.
export const PAYMENT_STATUS = {
  PENDING: 'PENDING', // Đang chờ khách thanh toán
  PAID: 'PAID',
  UNPAID: 'UNPAID', // Đơn COD — thu tiền khi giao hàng
  FAILED: 'FAILED', // Giao dịch thanh toán thất bại hoặc bị từ chối
  EXPIRED: 'EXPIRED', // Chưa thanh toán: hết thời hạn giữ hàng hoặc shop huỷ trước
  REFUND_PENDING: 'REFUND_PENDING', // Đã thanh toán nhưng sau đó huỷ đơn, đang chờ hoàn tiền
  REFUNDED: 'REFUNDED', // Shop đã hoàn tiền xong cho khách
} as const;

export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];

// Bảng chuyển trạng thái đơn hàng hợp lệ. Mọi chuyển đổi không nằm trong danh sách đều bị từ chối
// (ví dụ không cho khôi phục đơn CANCELLED đã trả kho). Trạng thái kết thúc ánh xạ mảng rỗng.
export const ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
} as const;

// Thời hạn (giờ) giữ hàng cho đơn chuyển khoản chưa thanh toán trước khi worker tự động huỷ và nhả kho.
export const PAYMENT_WINDOW_HOURS = 24;

// Số đơn hết hạn tối đa xử lý trong mỗi lượt quét (lấy từ đơn cũ nhất, lặp đến khi hết).
export const SWEEP_BATCH_SIZE = 100;

// Chu kỳ (phút) chạy worker quét đơn quá hạn — không cần quá dày để giảm tải truy vấn cho DB.
export const SWEEP_INTERVAL_MINUTES = 15;

// Phí vận chuyển tạm để 0 vì chưa tích hợp đơn vị vận chuyển; tách riêng thành hằng số có tên
// để phân biệt "chưa tính phí ship" với "miễn phí vận chuyển" và dễ cập nhật sau này.
export const SHIPPING_FEE_NOT_CALCULATED = 0;

export default {
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ORDER_TRANSITIONS,
  PAYMENT_WINDOW_HOURS,
  SWEEP_INTERVAL_MINUTES,
  SWEEP_BATCH_SIZE,
  SHIPPING_FEE_NOT_CALCULATED,
};

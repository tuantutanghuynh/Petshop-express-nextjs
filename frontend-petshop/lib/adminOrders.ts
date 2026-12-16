// [Giai đoạn 12B — Frontend Admin: Tổng quan, Đơn hàng, Báo giá, Liên hệ & Đánh giá | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Quy tắc bộ lọc, nhãn hiển thị và thao tác chuyển trạng thái cho trang quản lý đơn hàng (/admin/don-hang).
// Bộ lọc được lưu trên URL (chia sẻ được, hỗ trợ nút Back), nhãn khớp trang khách hàng và thao tác khớp ORDER_TRANSITIONS ở backend.

import { timeLeft } from './adminDashboard';
import { orderStatusLabel, type StatusTone } from './orders';
import { BRAND_SLUG } from './site';

// Các tab lọc trạng thái đơn hàng trên trang quản trị.
export const ORDER_TABS = [
  { key: 'all', label: 'Tất cả', status: null },
  { key: 'pending', label: 'Chờ thanh toán', status: 'PENDING_PAYMENT' },
  { key: 'confirmed', label: 'Đã xác nhận', status: 'CONFIRMED' },
  { key: 'processing', label: 'Đang xử lý', status: 'PROCESSING' },
  { key: 'completed', label: 'Hoàn tất', status: 'COMPLETED' },
  { key: 'cancelled', label: 'Đã huỷ', status: 'CANCELLED' },
] as const;

export type OrderTab = (typeof ORDER_TABS)[number]['key'];

export type OrdersQuery = {
  tab: OrderTab;
  q: string;
  page: number;
  ma: string | null;
};

export const ORDERS_PAGE_SIZE = 20;

// Header định danh thương hiệu (storefront) gửi kèm các endpoint quản lý đơn hàng.
export const ADMIN_BRAND_HEADERS = { 'X-Brand-Slug': BRAND_SLUG };

const BASE = '/admin/don-hang';
const CODE = /^[A-Za-z0-9-]{3,40}$/;

// Đọc và chuẩn hóa bộ lọc, từ khóa tìm kiếm, số trang và mã đơn đang mở từ query URL.
export function parseOrdersQuery(sp: URLSearchParams): OrdersQuery {
  const tab = ORDER_TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'all';
  const q = (sp.get('q') ?? '').trim();
  const page = Number(sp.get('page'));
  const ma = sp.get('ma');

  return {
    tab,
    q: q.length >= 2 && q.length <= 50 ? q : '',
    page: Number.isInteger(page) && page > 1 ? page : 1,
    ma: ma && CODE.test(ma) ? ma : null,
  };
}

// Tạo URL cho trang /admin/don-hang từ trạng thái truy vấn, lược bỏ tham số mặc định.
export function ordersHref(s: Partial<OrdersQuery>): string {
  const p = new URLSearchParams();
  if (s.tab && s.tab !== 'all') {
    p.set('tab', s.tab);
  }
  if (s.q) {
    p.set('q', s.q);
  }
  if (s.page && s.page > 1) {
    p.set('page', String(s.page));
  }
  if (s.ma) {
    p.set('ma', s.ma);
  }

  const qs = p.toString();
  return qs ? `${BASE}?${qs}` : BASE;
}

// Tạo đường dẫn API lấy danh sách đơn hàng admin theo bộ lọc và trang hiện tại.
export function ordersApiPath(s: OrdersQuery): string {
  const p = new URLSearchParams({
    page: String(s.page),
    pageSize: String(ORDERS_PAGE_SIZE),
  });
  const status = ORDER_TABS.find((t) => t.key === s.tab)?.status;
  if (status) {
    p.set('orderStatus', status);
  }
  if (s.q) {
    p.set('q', s.q);
  }

  return `/orders/admin/list?${p}`;
}

type StatusFields = {
  orderStatus: string;
  paymentStatus: string;
  expiresAt: string | null;
};

// Tạo nhãn và màu trạng thái đơn hàng; nếu đơn chờ chuyển khoản có hạn giữ hàng thì gắn thêm thời gian còn lại.
export function orderBadge(o: StatusFields, now: Date): { label: string; tone: StatusTone } {
  const base = orderStatusLabel(o);
  if (o.orderStatus !== 'PENDING_PAYMENT' || !o.expiresAt) {
    return base;
  }

  const left = timeLeft(o.expiresAt, now);
  return {
    ...base,
    label: `${base.label} · ${left === 'đã quá hạn' ? 'quá hạn' : left}`,
  };
}

const METHOD: Record<string, string> = {
  COD: 'COD',
  BANK_TRANSFER: 'Chuyển khoản',
  VNPAY: 'VNPay',
};

const PAYMENT: Record<string, string> = {
  PAID: 'Đã thanh toán',
  PENDING: 'Chờ thanh toán',
  UNPAID: 'Thu khi giao',
  EXPIRED: 'Quá hạn',
  FAILED: 'Thất bại',
  REFUND_PENDING: 'Chờ hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
};

// Ghép phương thức thanh toán và trạng thái thanh toán thành nhãn dễ đọc.
export function paymentLabel(method: string, status: string): string {
  return `${METHOD[method] ?? method} · ${PAYMENT[status] ?? status}`;
}

// Định dạng mốc hết hạn giữ hàng theo dạng "HH:mm dd/MM" giờ Việt Nam (UTC+7, không có DST).
export function holdUntilText(expiresAt: string): string {
  const d = new Date(Date.parse(expiresAt) + 7 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} ${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`;
}

export type OrderActionKind =
  | 'confirm-payment'
  | 'processing'
  | 'completed'
  | 'cancel'
  | 'refunded';

export type OrderAction = {
  kind: OrderActionKind;
  label: string;
  danger: boolean;
  ask: boolean;
  note?: string;
};

const CANCEL: OrderAction = {
  kind: 'cancel',
  label: 'Huỷ đơn & hoàn kho',
  danger: true,
  ask: true,
};

const CANCEL_PAID: OrderAction = {
  ...CANCEL,
  note: 'Khách đã trả tiền: sau khi huỷ, đơn chuyển sang «chờ hoàn tiền».',
};

// Trả về các thao tác hợp lệ theo trạng thái đơn (khớp ORDER_TRANSITIONS của backend).
// Các thao tác liên quan đến tiền hoặc hoàn kho luôn đặt ask: true để yêu cầu xác nhận trước.
export function orderActions(o: {
  orderStatus: string;
  paymentMethod: string;
  paymentStatus: string;
}): OrderAction[] {
  switch (o.orderStatus) {
    case 'PENDING_PAYMENT':
      return o.paymentMethod === 'BANK_TRANSFER'
        ? [
            {
              kind: 'confirm-payment',
              label: '✓ Xác nhận đã nhận tiền',
              danger: false,
              ask: true,
            },
            CANCEL,
          ]
        : [CANCEL];
    case 'CONFIRMED':
      return [
        { kind: 'processing', label: 'Đang giao', danger: false, ask: false },
        o.paymentStatus === 'PAID' ? CANCEL_PAID : CANCEL,
      ];
    case 'PROCESSING':
      return [
        {
          kind: 'completed',
          label: 'Hoàn tất',
          danger: false,
          ask: false,
          ...(o.paymentStatus === 'UNPAID' && {
            note: 'Đơn COD: hoàn tất nghĩa là đã thu tiền mặt.',
          }),
        },
      ];
    case 'CANCELLED':
      return o.paymentStatus === 'REFUND_PENDING'
        ? [
            {
              kind: 'refunded',
              label: '✓ Đã hoàn tiền cho khách',
              danger: false,
              ask: true,
              note: 'Bấm sau khi bạn đã chuyển tiền lại cho khách.',
            },
          ]
        : [];
    default:
      return [];
  }
}

// Ánh xạ loại thao tác đơn hàng sang đường dẫn API và JSON body tương ứng.
export function actionRequest(
  kind: OrderActionKind,
  id: string,
): { path: string; body?: string } {
  const base = `/orders/admin/${encodeURIComponent(id)}`;
  if (kind === 'confirm-payment') {
    return { path: `${base}/confirm-payment` };
  }
  if (kind === 'cancel') {
    return { path: `${base}/cancel` };
  }
  if (kind === 'refunded') {
    return { path: `${base}/refunded` };
  }

  return {
    path: `${base}/status`,
    body: JSON.stringify({ status: kind === 'processing' ? 'PROCESSING' : 'COMPLETED' }),
  };
}

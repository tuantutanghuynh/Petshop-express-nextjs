// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra các quy tắc xử lý cho màn hình quản trị đơn hàng (`/admin/don-hang`).
 *
 * File này đảm bảo:
 * - Trạng thái danh sách (tab, tìm kiếm, phân trang, mã đơn đang mở) được đồng bộ sạch sẽ trên URL.
 * - Nhãn trạng thái đơn hàng, phương thức thanh toán và hạn giữ hàng hiển thị thống nhất với trang khách hàng.
 * - Máy trạng thái hành động (orderActions) chỉ hiển thị những thao tác hợp lệ theo từng trạng thái đơn,
 *   có bước hỏi xác nhận trước các thao tác ảnh hưởng tiền/tồn kho, bao gồm cả luồng hoàn tiền cho đơn đã huỷ.
 */

import { describe, expect, it } from 'vitest';
import {
  actionRequest,
  holdUntilText,
  orderActions,
  orderBadge,
  ordersApiPath,
  ordersHref,
  parseOrdersQuery,
  paymentLabel,
} from '../lib/adminOrders';

// Mốc thời gian hiện tại cố định (05:00 UTC = 12:00 trưa giờ Việt Nam ngày 21/10/2026)
// để tính toán thời gian còn lại hoặc quá hạn giữ hàng một cách nhất quán.
const now = new Date('2026-10-21T05:00:00.000Z');

// Nhóm test kiểm tra đồng bộ trạng thái danh sách đơn hàng với query string trên URL và đường dẫn gọi API.
describe('URL state', () => {
  // Bối cảnh: URL có đầy đủ tham số hợp lệ (kèm khoảng trắng ở từ khoá) hoặc có tham số sai/nguy hiểm
  // → gọi parseOrdersQuery() →
  // Mong đợi: trim sạch từ khoá hợp lệ; với tab lạ, từ khoá quá ngắn, page âm hoặc mã đơn không hợp lệ thì fallback về mặc định.
  it('reads tab, search, page and the open order, falling back to defaults', () => {
    expect(
      parseOrdersQuery(new URLSearchParams('tab=pending&q=%20NP-26%20&page=3&ma=NP-261016-K3F9A2')),
    ).toEqual({
      tab: 'pending',
      q: 'NP-26',
      page: 3,
      ma: 'NP-261016-K3F9A2',
    });
    expect(
      parseOrdersQuery(new URLSearchParams('tab=weird&q=a&page=-2&ma=<x>')),
    ).toEqual({
      tab: 'all',
      q: '',
      page: 1,
      ma: null,
    });
  });

  // Bối cảnh: tạo URL trang quản trị đơn hàng với trạng thái mặc định hoặc trạng thái có bộ lọc
  // → gọi ordersHref() →
  // Mong đợi: chỉ ghi các tham số khác mặc định để mỗi trạng thái có đúng một URL gọn gàng.
  it('writes only what differs from the defaults', () => {
    expect(ordersHref({})).toBe('/admin/don-hang');
    expect(ordersHref({ tab: 'pending', q: 'mai', page: 2, ma: 'NP-1' })).toBe(
      '/admin/don-hang?tab=pending&q=mai&page=2&ma=NP-1',
    );
    expect(ordersHref({ tab: 'all', page: 1 })).toBe('/admin/don-hang');
  });

  // Bối cảnh: chuyển trạng thái lọc trên giao diện thành đường dẫn API backend
  // → gọi ordersApiPath() →
  // Mong đợi: ánh xạ tab sang orderStatus (in hoa), đính kèm từ khoá q nếu có, bỏ qua khi ở tab 'all'.
  it('builds the API request for a list state', () => {
    expect(ordersApiPath({ tab: 'processing', q: '0901', page: 2, ma: null })).toBe(
      '/orders/admin/list?page=2&pageSize=20&orderStatus=PROCESSING&q=0901',
    );
    expect(ordersApiPath({ tab: 'all', q: '', page: 1, ma: null })).toBe(
      '/orders/admin/list?page=1&pageSize=20',
    );
  });
});

// Nhóm test kiểm tra nhãn hiển thị trạng thái đơn hàng, thanh toán và hạn giữ chỗ.
describe('labels', () => {
  // Bối cảnh: đơn chờ chuyển khoản còn hạn (còn 2h30), đơn chờ chuyển khoản đã quá hạn, và đơn đã xác nhận
  // → gọi orderBadge() →
  // Mong đợi: hiển thị kèm thời gian giữ hàng còn lại hoặc chữ "quá hạn" cùng màu sắc (tone) tương ứng.
  it('adds the remaining hold to a pending transfer', () => {
    expect(
      orderBadge(
        {
          orderStatus: 'PENDING_PAYMENT',
          paymentStatus: 'PENDING',
          expiresAt: '2026-10-21T07:30:00.000Z',
        },
        now,
      ),
    ).toEqual({
      label: 'Chờ chuyển khoản · còn 2 giờ',
      tone: 'wait',
    });
    expect(
      orderBadge(
        {
          orderStatus: 'PENDING_PAYMENT',
          paymentStatus: 'PENDING',
          expiresAt: '2026-10-21T04:00:00.000Z',
        },
        now,
      ).label,
    ).toBe('Chờ chuyển khoản · quá hạn');
    expect(
      orderBadge(
        { orderStatus: 'CONFIRMED', paymentStatus: 'UNPAID', expiresAt: null },
        now,
      ),
    ).toEqual({
      label: 'Đã xác nhận',
      tone: 'ok',
    });
  });

  // Bối cảnh: các cặp phương thức thanh toán + trạng thái thanh toán khác nhau → gọi paymentLabel() →
  // Mong đợi: trả về chuỗi mô tả tiếng Việt dễ hiểu cho admin.
  it('describes how the order is paid', () => {
    expect(paymentLabel('COD', 'UNPAID')).toBe('COD · Thu khi giao');
    expect(paymentLabel('BANK_TRANSFER', 'PAID')).toBe('Chuyển khoản · Đã thanh toán');
    expect(paymentLabel('BANK_TRANSFER', 'EXPIRED')).toBe('Chuyển khoản · Quá hạn');
  });

  // Bối cảnh: mốc hết hạn giữ hàng dạng ISO UTC → gọi holdUntilText() →
  // Mong đợi: hiển thị theo giờ Việt Nam (UTC+7: 07:30 UTC → 14:30 ngày 21/10).
  it('shows the hold deadline in Vietnam time', () => {
    expect(holdUntilText('2026-10-21T07:30:00.000Z')).toBe('14:30 21/10');
  });
});

// Nhóm test kiểm tra danh sách thao tác quản trị được phép trên từng trạng thái đơn và endpoint tương ứng.
describe('orderActions', () => {
  // Hàm trợ giúp rút gọn: chỉ lấy danh sách mã hành động (kind) từ orderActions để dễ so sánh.
  const kinds = (o: { orderStatus: string; paymentMethod: string; paymentStatus: string }) =>
    orderActions(o).map((a) => a.kind);

  // Bối cảnh: duyệt qua các trạng thái chính trong vòng đời đơn hàng → gọi orderActions() →
  // Mong đợi: chỉ cho phép các bước chuyển trạng thái khớp với state machine ở backend;
  // đơn đã hoàn thành hoặc đã huỷ (không chờ hoàn tiền) không còn thao tác nào.
  it('follows the order state machine', () => {
    expect(
      kinds({
        orderStatus: 'PENDING_PAYMENT',
        paymentMethod: 'BANK_TRANSFER',
        paymentStatus: 'PENDING',
      }),
    ).toEqual(['confirm-payment', 'cancel']);
    expect(
      kinds({ orderStatus: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID' }),
    ).toEqual(['processing', 'cancel']);
    expect(
      kinds({ orderStatus: 'PROCESSING', paymentMethod: 'COD', paymentStatus: 'UNPAID' }),
    ).toEqual(['completed']);
    expect(
      kinds({ orderStatus: 'COMPLETED', paymentMethod: 'COD', paymentStatus: 'PAID' }),
    ).toEqual([]);
    expect(
      kinds({
        orderStatus: 'CANCELLED',
        paymentMethod: 'BANK_TRANSFER',
        paymentStatus: 'EXPIRED',
      }),
    ).toEqual([]);
  });

  // Bối cảnh: các thao tác nhạy cảm (xác nhận tiền, huỷ đơn, hoàn tất đơn COD) → gọi orderActions() →
  // Mong đợi: bật cờ hỏi xác nhận (ask: true), đánh dấu nút huỷ là nguy hiểm (danger: true),
  // và nhắc thu tiền mặt khi hoàn tất đơn COD chưa thanh toán.
  it('asks before money or stock moves, and notes COD cash on completion', () => {
    const pending = orderActions({
      orderStatus: 'PENDING_PAYMENT',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'PENDING',
    });
    expect(pending.map((a) => a.ask)).toEqual([true, true]);
    expect(pending[1].danger).toBe(true);
    expect(
      orderActions({ orderStatus: 'PROCESSING', paymentMethod: 'COD', paymentStatus: 'UNPAID' })[0]
        .note,
    ).toMatch(/tiền mặt/);
  });

  // Bối cảnh: từng loại hành động cùng mã đơn 'o1' → gọi actionRequest() →
  // Mong đợi: ánh xạ chính xác sang đường dẫn API và JSON body (nếu dùng endpoint đổi status).
  it('maps each action to its endpoint', () => {
    expect(actionRequest('confirm-payment', 'o1')).toEqual({
      path: '/orders/admin/o1/confirm-payment',
    });
    expect(actionRequest('cancel', 'o1')).toEqual({
      path: '/orders/admin/o1/cancel',
    });
    expect(actionRequest('processing', 'o1')).toEqual({
      path: '/orders/admin/o1/status',
      body: '{"status":"PROCESSING"}',
    });
    expect(actionRequest('completed', 'o1')).toEqual({
      path: '/orders/admin/o1/status',
      body: '{"status":"COMPLETED"}',
    });
  });
});

// Nhóm test dành riêng cho kịch bản đơn đã chuyển khoản nhưng sau đó bị huỷ (luồng theo dõi hoàn tiền).
describe('a paid order that was cancelled', () => {
  // Dữ liệu mẫu: đơn chuyển khoản đã bị huỷ và đang ở trạng thái chờ hoàn tiền cho khách.
  const waiting = {
    orderStatus: 'CANCELLED',
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'REFUND_PENDING',
  };

  // Bối cảnh: đơn đang chờ hoàn tiền và đơn đã hoàn tiền xong → gọi orderActions() và actionRequest() →
  // Mong đợi: chỉ còn 1 nút đánh dấu đã hoàn tiền (có hỏi xác nhận) trỏ đúng API; khi đã REFUNDED thì không còn nút nào.
  it('offers one action, marking the refund done, and asks first', () => {
    const actions = orderActions(waiting);
    expect(actions.map((a) => [a.kind, a.label, a.ask])).toEqual([
      ['refunded', '✓ Đã hoàn tiền cho khách', true],
    ]);
    expect(actionRequest('refunded', 'o1')).toEqual({ path: '/orders/admin/o1/refunded' });
    expect(orderActions({ ...waiting, paymentStatus: 'REFUNDED' })).toEqual([]);
  });

  // Bối cảnh: đơn bị huỷ ở trạng thái chờ hoàn tiền và đã hoàn tiền → gọi orderBadge() và paymentLabel() →
  // Mong đợi: cả badge trạng thái đơn lẫn dòng thanh toán đều thể hiện rõ tiến độ hoàn tiền.
  it('names the refund in the badge and the payment line', () => {
    expect(orderBadge({ ...waiting, expiresAt: null }, new Date())).toEqual({
      label: 'Đã huỷ · chờ hoàn tiền',
      tone: 'wait',
    });
    expect(
      orderBadge({ ...waiting, paymentStatus: 'REFUNDED', expiresAt: null }, new Date()),
    ).toEqual({
      label: 'Đã huỷ · đã hoàn tiền',
      tone: 'off',
    });
    expect(paymentLabel('BANK_TRANSFER', 'REFUND_PENDING')).toBe('Chuyển khoản · Chờ hoàn tiền');
    expect(paymentLabel('BANK_TRANSFER', 'REFUNDED')).toBe('Chuyển khoản · Đã hoàn tiền');
  });

  // Bối cảnh: đơn chuyển khoản đã xác nhận thanh toán (PAID) và admin muốn bấm huỷ → gọi orderActions() →
  // Mong đợi: nút huỷ bật xác nhận (ask: true) và kèm ghi chú cảnh báo cần hoàn tiền cho khách.
  it('warns before cancelling an order that was already paid', () => {
    const cancel = orderActions({
      orderStatus: 'CONFIRMED',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'PAID',
    })[1];
    expect(cancel).toMatchObject({ kind: 'cancel', ask: true });
    expect(cancel.note).toMatch(/hoàn tiền/);
  });
});

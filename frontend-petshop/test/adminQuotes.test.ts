// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra các hàm tiện ích cho màn hình quản trị yêu cầu báo giá (`/admin/bao-gia`).
 *
 * File này kiểm chứng:
 * - Đồng bộ trạng thái tab và phân trang trên URL (mặc định mở tab 'new' = "Mới" và ẩn khỏi URL).
 * - Các thao tác chuyển trạng thái hợp lệ của yêu cầu báo giá (NEW → CONTACTED → CLOSED) kèm xác nhận thao tác nguy hiểm.
 * - Phân tích số tiền chốt thực tế chủ shop nhập (VND nguyên) và tính tổng giá niêm yết trên web của các mặt hàng khách hỏi.
 */

import { describe, expect, it } from 'vitest';
import {
  parseAmount,
  parseQuotesQuery,
  quoteActions,
  quotesApiPath,
  quotesHref,
  webTotal,
} from '../lib/adminQuotes';

// Nhóm test kiểm tra đọc/ghi query string trên URL và dựng đường dẫn API cho danh sách yêu cầu báo giá.
describe('quotes URL state', () => {
  // Bối cảnh: URL rỗng, URL hợp lệ, URL chứa giá trị rác; cùng các trường hợp dựng lại href
  // → gọi parseQuotesQuery() và quotesHref() →
  // Mong đợi: mặc định fallback về { tab: 'new', page: 1 } và lược bỏ tham số mặc định khi tạo đường dẫn trang quản trị.
  it('reads and writes tab + page with "new" as the default', () => {
    expect(parseQuotesQuery(new URLSearchParams(''))).toEqual({ tab: 'new', page: 1 });
    expect(parseQuotesQuery(new URLSearchParams('tab=closed&page=2'))).toEqual({
      tab: 'closed',
      page: 2,
    });
    expect(parseQuotesQuery(new URLSearchParams('tab=x&page=0'))).toEqual({
      tab: 'new',
      page: 1,
    });
    expect(quotesHref({ tab: 'new', page: 1 })).toBe('/admin/bao-gia');
    expect(quotesHref({ tab: 'all', page: 3 })).toBe('/admin/bao-gia?tab=all&page=3');
  });

  // Bối cảnh: lọc theo tab cụ thể ('contacted') hoặc xem tất cả ('all') → gọi quotesApiPath() →
  // Mong đợi: gắn tham số status in hoa khi lọc theo tab và bỏ status khi xem tất cả, luôn cố định pageSize=20.
  it('builds the API request', () => {
    expect(quotesApiPath({ tab: 'contacted', page: 2 })).toBe(
      '/quote-requests/admin/list?page=2&pageSize=20&status=CONTACTED',
    );
    expect(quotesApiPath({ tab: 'all', page: 1 })).toBe(
      '/quote-requests/admin/list?page=1&pageSize=20',
    );
  });
});

// Nhóm test kiểm tra danh sách hành động có thể thực hiện trên từng trạng thái báo giá.
describe('quoteActions', () => {
  // Hàm trợ giúp chỉ lấy danh sách mã hành động (kind) để dễ đối chiếu.
  const kinds = (s: string) => quoteActions(s).map((a) => a.kind);

  // Bối cảnh: yêu cầu báo giá ở 3 trạng thái NEW, CONTACTED, CLOSED → gọi quoteActions() →
  // Mong đợi: mỗi trạng thái chỉ gợi ý đúng các bước chuyển tiếp hợp lệ tương ứng.
  it('offers the next steps of each status', () => {
    expect(kinds('NEW')).toEqual(['contacted', 'close', 'delete']);
    expect(kinds('CONTACTED')).toEqual(['close', 'reopen-new']);
    expect(kinds('CLOSED')).toEqual(['edit-amount', 'reopen']);
  });

  // Bối cảnh: thao tác xoá yêu cầu ở trạng thái NEW và mở lại yêu cầu đã chốt ở trạng thái CLOSED
  // → gọi quoteActions() →
  // Mong đợi: cả hai đều bật cờ ask: true để hỏi xác nhận trước khi mất dữ liệu hoặc xoá số tiền đã chốt.
  it('asks before deleting or wiping a closed amount', () => {
    expect(quoteActions('NEW').find((a) => a.kind === 'delete')?.ask).toBe(true);
    expect(quoteActions('CLOSED').find((a) => a.kind === 'reopen')?.ask).toBe(true);
  });
});

// Nhóm test kiểm tra phân tích số tiền chốt (parseAmount) và cộng tổng giá web (webTotal).
describe('parseAmount / webTotal', () => {
  // Bối cảnh: số tiền nguyên VND gõ kèm dấu chấm, khoảng trắng phân cách nghìn hoặc bằng 0
  // → gọi parseAmount() →
  // Mong đợi: lọc sạch ký tự ngăn cách và trả về đúng giá trị số nguyên.
  it('accepts whole VND amounts typed with dots or spaces', () => {
    expect(parseAmount('350.000')).toBe(350000);
    expect(parseAmount(' 1 250 000 ')).toBe(1250000);
    expect(parseAmount('0')).toBe(0);
  });

  // Bối cảnh: chuỗi rỗng, chữ cái, số âm, số thập phân có dấu phẩy, hoặc số vượt ngưỡng 2 tỷ
  // → duyệt gọi parseAmount() →
  // Mong đợi: từ chối toàn bộ (trả về null).
  it('refuses empty, negative, decimal or huge amounts', () => {
    for (const v of ['', 'abc', '-5', '12,5', '2000000001'])
      expect(parseAmount(v), v).toBeNull();
  });

  // Bối cảnh: danh sách các dòng sản phẩm khách yêu cầu báo giá kèm thành tiền (lineTotal)
  // → gọi webTotal() →
  // Mong đợi: trả về tổng giá niêm yết trên web của tất cả các dòng (54.000 + 215.000 = 269.000).
  it('adds the web prices of the requested items', () => {
    expect(webTotal([{ lineTotal: 54000 }, { lineTotal: 215000 }])).toBe(269000);
  });
});

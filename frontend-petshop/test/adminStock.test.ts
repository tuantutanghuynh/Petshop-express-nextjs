// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho logic điều chỉnh tồn kho và kiểm kho trong form sản phẩm admin (spec 2026-11-07 D2).
 *
 * Sổ kho ở backend mới là nguồn chân lý (source of truth); các hàm ở frontend này giúp bắt lỗi
 * nhập liệu sớm trước khi gọi API, định dạng payload gửi lên và tính trước số tồn kho dự kiến
 * (`previewAfter`) cho admin xem trực quan.
 */
import { describe, expect, it } from 'vitest';
import {
  REASON_LABELS,
  adjustBody,
  parseCount,
  previewAfter,
  reasonsFor,
  stocktakeBody,
  validateAdjust,
  validateStocktake,
} from '../lib/adminStock';

// Nhóm test danh mục lý do nhập/xuất kho và nhãn hiển thị tiếng Việt.
describe('reasons', () => {
  // Bối cảnh: Tất cả mã lý do có thể xuất hiện trong sổ kho (ledger)
  // → Tra cứu từng mã trong `REASON_LABELS`
  // → Mong đợi: Mọi mã đều có nhãn hiển thị tương ứng (không bị undefined/rỗng).
  it('names every reason the ledger can hold', () => {
    for (const r of [
      'OPENING',
      'PURCHASE',
      'DAMAGED',
      'RETURN',
      'OTHER',
      'STOCKTAKE',
      'SALE',
      'CANCEL_RESTOCK',
    ])
      expect(REASON_LABELS[r]).toBeTruthy();
  });

  // Bối cảnh: Chiều điều chỉnh nhập kho (`in`) và xuất kho (`out`)
  // → Gọi `reasonsFor('in')` và `reasonsFor('out')`
  // → Mong đợi: Chỉ trả về các lý do phù hợp với từng chiều (không hiện "Hàng hỏng" khi nhập kho).
  it('offers only the reasons that fit the direction', () => {
    expect(reasonsFor('in').map((r) => r.value)).toEqual(['PURCHASE', 'RETURN', 'OTHER']);
    expect(reasonsFor('out').map((r) => r.value)).toEqual(['DAMAGED', 'OTHER']);
  });
});

// Nhóm test hàm parse số lượng nguyên không âm từ chuỗi người dùng nhập.
describe('parseCount', () => {
  // Bối cảnh: Chuỗi số nguyên hợp lệ (kể cả có khoảng trắng, số 0) và các chuỗi sai định dạng
  //   (rỗng, số âm, thập phân, ký pháp khoa học, chữ cái, vượt giới hạn int32)
  // → Gọi `parseCount`
  // → Mong đợi: Trả về số nguyên với đầu vào hợp lệ và trả `null` với mọi trường hợp sai.
  it('accepts plain non-negative integers only', () => {
    expect(parseCount(' 12 ')).toBe(12);
    expect(parseCount('0')).toBe(0);
    for (const bad of ['', '-1', '1.5', '1e3', 'abc', '2147483648'])
      expect(parseCount(bad)).toBeNull();
  });
});

// Nhóm test kiểm tra hợp lệ form điều chỉnh tăng/giảm tồn kho (`validateAdjust`).
describe('validateAdjust', () => {
  // Bối cảnh: Số lượng bằng 0, thiếu lý do, và đầu vào đầy đủ hợp lệ
  // → Gọi `validateAdjust`
  // → Mong đợi: Báo lỗi số lượng > 0 hoặc thiếu lý do; trả về `{}` khi hợp lệ.
  it('needs a positive quantity and a reason', () => {
    expect(validateAdjust({ quantity: '0', reason: 'PURCHASE', note: '' })).toEqual({
      quantity: 'Nhập số lượng lớn hơn 0',
    });
    expect(validateAdjust({ quantity: '2', reason: '', note: '' })).toEqual({
      reason: 'Chọn lý do',
    });
    expect(validateAdjust({ quantity: '2', reason: 'PURCHASE', note: '' })).toEqual({});
  });

  // Bối cảnh: Chọn lý do "Khác" (`OTHER`) nhưng ghi chú toàn khoảng trắng; hoặc ghi chú dài 501 ký tự
  // → Gọi `validateAdjust`
  // → Mong đợi: Bắt buộc nhập ghi chú khi chọn "Khác" và giới hạn tối đa 500 ký tự.
  it('needs a note for "Khác", and at most 500 characters', () => {
    expect(validateAdjust({ quantity: '2', reason: 'OTHER', note: '  ' })).toEqual({
      note: 'Ghi rõ lý do khi chọn “Khác”',
    });
    expect(validateAdjust({ quantity: '2', reason: 'PURCHASE', note: 'x'.repeat(501) })).toEqual({
      note: 'Ghi chú tối đa 500 ký tự',
    });
  });
});

// Nhóm test kiểm tra hợp lệ form kiểm kho (`validateStocktake`).
describe('validateStocktake', () => {
  // Bối cảnh: Ô số đếm bỏ trống, số đếm thấp hơn số đang giữ cho đơn chờ thanh toán (`reserved = 2`),
  //   và số đếm đúng bằng số đang giữ
  // → Gọi `validateStocktake`
  // → Mong đợi: Từ chối khi rỗng hoặc nhỏ hơn `reserved`; cho phép khi >= `reserved`.
  it('refuses a count below what is held for pending orders', () => {
    expect(validateStocktake({ counted: '', note: '' }, 0)).toEqual({
      counted: 'Nhập số đếm được (0 trở lên)',
    });
    expect(validateStocktake({ counted: '1', note: '' }, 2)).toEqual({
      counted: 'Không thể thấp hơn 2 đang giữ cho đơn chờ thanh toán',
    });
    expect(validateStocktake({ counted: '2', note: '' }, 2)).toEqual({});
  });
});

// Nhóm test tạo payload JSON gửi lên API điều chỉnh kho và kiểm kho.
describe('request bodies', () => {
  // Bối cảnh: Phiếu nhập kho có ghi chú thừa khoảng trắng, phiếu xuất kho không ghi chú, và phiếu kiểm kho
  // → Gọi `adjustBody` và `stocktakeBody`
  // → Mong đợi: Gắn dấu dương/âm cho `delta` theo chiều nhập/xuất, trim `note` hoặc đổi thành `null` nếu rỗng.
  it('signs the delta by direction and sends a trimmed note or null', () => {
    expect(adjustBody('in', { quantity: '5', reason: 'PURCHASE', note: ' lô 11/2026 ' })).toEqual({
      type: 'ADJUST',
      delta: 5,
      reason: 'PURCHASE',
      note: 'lô 11/2026',
    });
    expect(adjustBody('out', { quantity: '2', reason: 'DAMAGED', note: '' })).toEqual({
      type: 'ADJUST',
      delta: -2,
      reason: 'DAMAGED',
      note: null,
    });
    expect(stocktakeBody({ counted: '7', note: '' })).toEqual({
      type: 'STOCKTAKE',
      countedQuantity: 7,
      note: null,
    });
  });
});

// Nhóm test tính toán số tồn kho dự kiến sau thao tác để hiển thị xem trước trên UI.
describe('previewAfter', () => {
  // Bối cảnh: Tồn hiện tại là 12; thử nhập +5, xuất -2, kiểm kho thành 9, và nhập ký tự không phải số
  // → Gọi `previewAfter`
  // → Mong đợi: Trả về 17, 10, 9 tương ứng; trả về `null` khi ô nhập không phải số hợp lệ.
  it('shows the stock after the change, or null while the input is not a number', () => {
    expect(previewAfter(12, { kind: 'adjust', direction: 'in', quantity: '5' })).toBe(17);
    expect(previewAfter(12, { kind: 'adjust', direction: 'out', quantity: '2' })).toBe(10);
    expect(previewAfter(12, { kind: 'stocktake', counted: '9' })).toBe(9);
    expect(previewAfter(12, { kind: 'adjust', direction: 'in', quantity: 'x' })).toBeNull();
  });
});

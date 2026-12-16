// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Xử lý kiểm tra dữ liệu và tạo payload điều chỉnh / kiểm kê tồn kho cho form quản trị
// (spec 2026-11-07 D2, test/adminStock.test.ts). Sổ kho do backend quản lý
// (POST /products/variants/:id/stock-movements, ADR-007): từ chối tồn kho thấp hơn số lượng
// đang giữ (409) và chỉ chấp nhận các lý do hợp lệ từ admin; module này bắt lỗi sớm trước khi gọi API.

import type { FieldErrors } from './forms';

export type Direction = 'in' | 'out';

export type AdjustInput = {
  quantity: string;
  reason: string;
  note: string;
};

export type StocktakeInput = {
  counted: string;
  note: string;
};

// Giới hạn kiểu INT của Postgres (cột tồn kho) và độ dài tối đa của ghi chú
const MAX_DB_INT = 2_147_483_647;
const MAX_NOTE = 500;

// Nhãn tiếng Việt cho toàn bộ lý do xuất/nhập trong sổ kho, gồm cả các loại do hệ thống tự ghi
export const REASON_LABELS: Record<string, string> = {
  OPENING: 'Tồn đầu',
  PURCHASE: 'Nhập hàng',
  DAMAGED: 'Hỏng / hết hạn / thất lạc',
  RETURN: 'Khách trả hàng',
  OTHER: 'Khác',
  STOCKTAKE: 'Kiểm kê',
  SALE: 'Bán hàng',
  CANCEL_RESTOCK: 'Hoàn kho do huỷ đơn',
};

const REASONS_BY_DIRECTION: Record<Direction, string[]> = {
  in: ['PURCHASE', 'RETURN', 'OTHER'],
  out: ['DAMAGED', 'OTHER'],
};

// Trả về danh sách lựa chọn lý do tương ứng với chiều nhập ('in') hoặc xuất ('out')
export function reasonsFor(direction: Direction): { value: string; label: string }[] {
  return REASONS_BY_DIRECTION[direction].map((value) => ({
    value,
    label: REASON_LABELS[value],
  }));
}

// Chuyển chuỗi nhập thành số nguyên không âm nằm trong giới hạn cột stock, trả về null nếu không hợp lệ
export function parseCount(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) {
    return null;
  }

  const n = Number(t);
  return n <= MAX_DB_INT ? n : null;
}

const noteError = (note: string) =>
  (note.length > MAX_NOTE ? 'Ghi chú tối đa 500 ký tự' : undefined);

// Kiểm tra hợp lệ cho form điều chỉnh tăng/giảm tồn kho
export function validateAdjust(v: AdjustInput): FieldErrors {
  const errors: FieldErrors = {};
  const quantity = parseCount(v.quantity);

  if (quantity === null || quantity === 0) {
    errors.quantity = 'Nhập số lượng lớn hơn 0';
  }
  if (!v.reason) {
    errors.reason = 'Chọn lý do';
  }

  // Bắt buộc ghi chú khi chọn "Khác" để lịch sử biến động kho luôn rõ nguyên nhân
  if (v.reason === 'OTHER' && !v.note.trim()) {
    errors.note = 'Ghi rõ lý do khi chọn “Khác”';
  }

  const tooLong = noteError(v.note);
  if (tooLong) {
    errors.note = tooLong;
  }

  return errors;
}

// Kiểm tra hợp lệ cho form kiểm kê tồn kho thực tế (không được thấp hơn số lượng đang giữ đơn)
export function validateStocktake(v: StocktakeInput, reserved: number): FieldErrors {
  const errors: FieldErrors = {};
  const counted = parseCount(v.counted);

  if (counted === null) {
    errors.counted = 'Nhập số đếm được (0 trở lên)';
  } else if (counted < reserved) {
    errors.counted = `Không thể thấp hơn ${reserved} đang giữ cho đơn chờ thanh toán`;
  }

  const tooLong = noteError(v.note);
  if (tooLong) {
    errors.note = tooLong;
  }

  return errors;
}

const cleanNote = (note: string) => note.trim() || null;

// Tạo request body gửi lên API khi admin điều chỉnh nhập/xuất kho
export function adjustBody(direction: Direction, v: AdjustInput) {
  const quantity = parseCount(v.quantity) ?? 0;

  return {
    type: 'ADJUST' as const,
    delta: direction === 'in' ? quantity : -quantity,
    reason: v.reason,
    note: cleanNote(v.note),
  };
}

// Tạo request body gửi lên API khi admin ghi nhận số lượng kiểm kê
export function stocktakeBody(v: StocktakeInput) {
  return {
    type: 'STOCKTAKE' as const,
    countedQuantity: parseCount(v.counted) ?? 0,
    note: cleanNote(v.note),
  };
}

export type Change =
  | { kind: 'adjust'; direction: Direction; quantity: string }
  | { kind: 'stocktake'; counted: string };

// Tính trước mức tồn kho sau khi áp dụng thay đổi để hiển thị xem trước; trả về null nếu chưa nhập số hợp lệ
export function previewAfter(stock: number, change: Change): number | null {
  if (change.kind === 'stocktake') {
    return parseCount(change.counted);
  }

  const quantity = parseCount(change.quantity);
  if (quantity === null) {
    return null;
  }

  return change.direction === 'in' ? stock + quantity : stock - quantity;
}

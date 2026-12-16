// [Giai đoạn 5 — Backend: Giỏ hàng, Đặt hàng, Idempotency & Worker Quá hạn | Bước 2/6] Xem: docs/REBUILD_INDEX.md
// Sinh mã đơn hàng dễ đọc cho khách hàng và cơ chế thử lại khi xảy ra trùng mã ở tầng database.

import crypto from 'crypto';
import { Prisma } from '@prisma/client';

const TAIL_LENGTH = 6;
const MAX_TRIES = 3;

// Tạo mã đơn dạng NP-YYMMDD-XXXXXX (VD: NP-260918-K3F9A2).
// Ngày giúp CSKH tra cứu nhanh; 6 ký tự base-36 ngẫu nhiên (~2 tỷ mã/ngày) chống đoán mã và tránh lộ lượng đơn hàng ngày.
export function generateOrderCode(): string {
  const d = new Date();
  const date = [
    String(d.getFullYear()).slice(2),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('');

  const tail = crypto
    .randomInt(0, 36 ** TAIL_LENGTH)
    .toString(36)
    .toUpperCase()
    .padStart(TAIL_LENGTH, '0');

  return `NP-${date}-${tail}`;
}

// Kiểm tra lỗi Prisma có phải do vi phạm unique index (P2002) trên cột `code` hay không.
function isCodeTaken(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? {}).includes('"code"');
}

// Chạy hàm đặt hàng và tự động thử lại tối đa MAX_TRIES lần nếu mã đơn sinh ra bị trùng trong DB.
// Khi gặp lỗi unique, PostgreSQL sẽ huỷ toàn bộ transaction nên lần thử thất bại không để lại dữ liệu rác.
export async function withFreshCode<T>(placeOrder: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await placeOrder();
    } catch (err) {
      if (attempt >= MAX_TRIES || !isCodeTaken(err)) {
        throw err;
      }
    }
  }
}

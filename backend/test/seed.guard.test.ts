// [Giai đoạn 0 — Backend Test: Hạ tầng DB & Ràng buộc Schema] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { assertLocalDatabase } from '../scripts/localDbGuard';

/**
 * Kiểm thử chốt chặn bảo vệ database khi chạy script seed dữ liệu mẫu (`assertLocalDatabase`).
 *
 * Tại sao cần kiểm tra?
 * Script seed danh mục demo sẽ ghi dữ liệu mẫu vào bất kỳ DB nào mà `DATABASE_URL` trỏ tới.
 * Môi trường production là cửa hàng thật với dữ liệu khách hàng thật, nên chốt chặn này
 * phải kiên quyết từ chối mọi URL không nằm trên máy cục bộ (localhost / 127.0.0.1).
 */

// Nhóm kịch bản kiểm tra hàm `assertLocalDatabase` với URL cục bộ, URL từ xa, tên miền giả mạo và URL lỗi.
describe('assertLocalDatabase', () => {
  // Bối cảnh: `DATABASE_URL` trỏ tới PostgreSQL chạy trong Docker cục bộ (`localhost` hoặc `127.0.0.1`).
  // Hành động: Gọi `assertLocalDatabase` với hai định dạng URL local.
  // Kết quả mong đợi: Cho phép đi qua mà không ném lỗi.
  it('accepts the local Docker database', () => {
    expect(() =>
      assertLocalDatabase('postgresql://u:p@localhost:5434/tupetshop_dev'),
    ).not.toThrow();
    expect(() =>
      assertLocalDatabase(
        'postgresql://u:p@127.0.0.1:5434/tupetshop_dev?schema=public',
      ),
    ).not.toThrow();
  });

  // Bối cảnh: `DATABASE_URL` trỏ tới máy chủ từ xa (như Supabase production hoặc host bên ngoài).
  // Hành động: Gọi `assertLocalDatabase` với các URL DB từ xa.
  // Kết quả mong đợi: Ném lỗi có chứa từ `local` để chặn đứng việc seed nhầm vào production.
  it('refuses a remote host such as the Supabase production database', () => {
    expect(() =>
      assertLocalDatabase(
        'postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres',
      ),
    ).toThrow(/local/);
    expect(() =>
      assertLocalDatabase('postgresql://u:p@db.example.com:5432/tupetshop_dev'),
    ).toThrow(/local/);
  });

  // Bối cảnh: Tên miền bên ngoài có tiền tố `localhost.` hòng đánh lừa kiểm tra kiểu `startsWith`.
  // Hành động: Gọi `assertLocalDatabase` với host `localhost.evil.com`.
  // Kết quả mong đợi: Vẫn bị từ chối và ném lỗi chứa `local` vì hostname thật không phải `localhost`.
  it('refuses a host that only looks local', () => {
    expect(() =>
      assertLocalDatabase('postgresql://u:p@localhost.evil.com:5432/x'),
    ).toThrow(/local/);
  });

  // Bối cảnh: Biến môi trường `DATABASE_URL` bị thiếu (`undefined`) hoặc không đúng cú pháp URL.
  // Hành động: Gọi `assertLocalDatabase` với `undefined` và chuỗi `'not a url'`.
  // Kết quả mong đợi: Ném lỗi nhắc rõ `DATABASE_URL`.
  it('refuses a missing or malformed URL', () => {
    expect(() => assertLocalDatabase(undefined)).toThrow(/DATABASE_URL/);
    expect(() => assertLocalDatabase('not a url')).toThrow(/DATABASE_URL/);
  });
});

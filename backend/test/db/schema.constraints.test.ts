// [Giai đoạn 0 — Backend Test: Hạ tầng DB & Ràng buộc Schema] Xem: docs/REBUILD_INDEX.md
// Kiểm thử các ràng buộc toàn vẹn ở chính tầng cơ sở dữ liệu PostgreSQL
// (audit wave 4, migration 20261213120000), độc lập với logic ở tầng ứng dụng:
// - Ràng buộc khoá ngoại tự tham chiếu trên bảng `Category` (không trỏ cha không tồn tại,
//   không xoá danh mục cha khi vẫn còn danh mục con).
// - Ràng buộc khoá ngoại, tính duy nhất (`tokenHash`), xoá dây chuyền (`ON DELETE CASCADE`)
//   và chính sách giữ/dọn `RefreshToken` hết hạn sau 1 tháng để phát hiện token bị đánh cắp.

import { describe, expect, it } from 'vitest';
import { issueRefreshToken } from '../../services/token.service';
import { pruneRefreshTokens } from '../../workers/pruneRefreshTokens';
import { countRows, pool } from './helpers/db';
import { createBrand, createUser } from './helpers/factories';

// Chạy câu lệnh SQL trực tiếp trên pool và trả về `'ok'` nếu thành công,
// hoặc mã lỗi SQLSTATE của PostgreSQL (ví dụ: `23503` foreign key, `23505` unique) nếu thất bại.
const sqlState = (sql: string, params: unknown[] = []) =>
  pool.query(sql, params).then(
    () => 'ok',
    (e: { code: string }) => e.code,
  );

// Nhóm kiểm thử ràng buộc toàn vẹn cây danh mục trong bảng `Category`.
describe('categories', () => {
  // Bối cảnh: Đã có một danh mục gốc (`root`) và một danh mục con (`child`) trực thuộc nó.
  // Hành động: Thử cập nhật `parentId` của `child` sang ID không tồn tại và thử xoá `root`.
  // Kỳ vọng: PostgreSQL từ chối cập nhật với lỗi `23503` (vi phạm khoá ngoại)
  // và từ chối xoá `root` với lỗi `23001`/`23503` (RESTRICT/FK khi vẫn còn danh mục con).
  it('cannot point at a parent that does not exist, nor lose a parent that has children', async () => {
    const { root, child } = await createBrand();

    expect(
      await sqlState(`UPDATE "Category" SET "parentId" = 'missing' WHERE id = $1`, [child.id]),
    ).toBe('23503');
    expect(await sqlState(`DELETE FROM "Category" WHERE id = $1`, [root.id])).toMatch(
      /^23(001|503)$/,
    );
  });
});

// Nhóm kiểm thử ràng buộc toàn vẹn và vòng đời lưu trữ của bảng `RefreshToken`.
describe('refresh tokens', () => {
  // Câu SQL chèn trực tiếp token với cùng một `tokenHash` để kiểm chứng ràng buộc FK và UNIQUE.
  const insert = `INSERT INTO "RefreshToken" (id, "userId", "tokenHash", "expiresAt") VALUES ($1, $2, 'same-hash', now())`;

  // Bối cảnh: Có 1 người dùng hợp lệ trong bảng `User`.
  // Hành động: Chèn token cho user không tồn tại -> chèn hợp lệ -> chèn trùng `tokenHash` -> xoá user.
  // Kỳ vọng: Chèn user không tồn tại bị lỗi `23503`; chèn hợp lệ thành công (`ok`);
  // chèn trùng hash bị lỗi `23505` (unique); xoá user sẽ xoá sạch các `RefreshToken` liên quan.
  it('belong to an existing user, are unique, and go with the account', async () => {
    const u = await createUser();

    expect(await sqlState(insert, ['a', 'missing'])).toBe('23503');
    expect(await sqlState(insert, ['a', u.id])).toBe('ok');
    expect(await sqlState(insert, ['b', u.id])).toBe('23505');

    // Xoá tài khoản người dùng và xác nhận bảng RefreshToken được dọn sạch theo CASCADE
    await pool.query('DELETE FROM "User" WHERE id = $1', [u.id]);
    expect(await countRows('RefreshToken')).toBe(0);
  });

  // Bối cảnh: Có 3 refresh token của cùng một người dùng:
  // - Token 0: đã hết hạn 31 ngày trước (quá ngưỡng lưu giữ 1 tháng).
  // - Token 1: đã bị thu hồi (`revokedAt`) và mới hết hạn 2 ngày trước.
  // - Token 2: vẫn còn hạn bình thường.
  // Hành động: Chạy worker `pruneRefreshTokens()`.
  // Kỳ vọng: Chỉ xoá 1 bản ghi (token đã hết hạn quá 30 ngày), giữ lại 2 bản ghi còn lại
  // (vì token mới bị thu hồi/hết hạn gần đây cần được giữ lại để phát hiện hành vi dùng lại token bị trộm).
  it('are deleted a month after they expire, not before: a spent one is what reveals a stolen copy', async () => {
    // Chuẩn bị 3 refresh token cho người dùng
    const u = await createUser();
    await issueRefreshToken(u.id);
    await issueRefreshToken(u.id);
    await issueRefreshToken(u.id);

    // Chỉnh thời điểm hết hạn/thu hồi trực tiếp trong DB để mô phỏng 3 trạng thái tuổi token
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM "RefreshToken"');
    await pool.query(
      `UPDATE "RefreshToken" SET "expiresAt" = now() AT TIME ZONE 'UTC' - interval '31 days' WHERE id = $1`,
      [rows[0].id],
    );
    await pool.query(
      `UPDATE "RefreshToken" SET "revokedAt" = now() AT TIME ZONE 'UTC', "expiresAt" = now() AT TIME ZONE 'UTC' - interval '2 days' WHERE id = $1`,
      [rows[1].id],
    );

    // Chạy tác vụ dọn dẹp và kiểm tra đúng 1 token quá hạn lâu bị xoá, 2 token còn lại được giữ
    expect(await pruneRefreshTokens()).toBe(1);
    expect(await countRows('RefreshToken')).toBe(2);
  });
});

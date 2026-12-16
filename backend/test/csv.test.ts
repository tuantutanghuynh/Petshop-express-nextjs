// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm xuất dữ liệu CSV (`csvCell` và `toCsv` trong `utils/csv`).
 *
 * Mục đích (theo spec 2026-11-07 xuất danh sách người đăng ký nhận bản tin):
 * - Đảm bảo file CSV mở trực tiếp trên Excel vẫn giữ nguyên tiếng Việt có dấu (nhờ UTF-8 BOM
 *   ở đầu file và ký tự xuống dòng CRLF).
 * - Chống lỗ hổng CSV Injection (Formula Injection): không để bất kỳ ô dữ liệu nào bị Excel
 *   hiểu nhầm và thực thi như một công thức.
 */
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../utils/csv';

// Nhóm test hàm định dạng từng ô CSV (bọc dấu ngoặc kép, escape ngoặc kép và vô hiệu hóa công thức).
describe('csvCell', () => {
  // Đầu vào: chuỗi thông thường và chuỗi có chứa dấu ngoặc kép bên trong
  // → gọi csvCell → luôn bọc trong dấu ngoặc kép và nhân đôi dấu ngoặc kép nội bộ theo chuẩn RFC 4180.
  it('quotes every cell and doubles inner quotes', () => {
    expect(csvCell('an@example.com')).toBe('"an@example.com"');
    expect(csvCell('a"b')).toBe('"a""b"');
  });

  // Đầu vào: các chuỗi bắt đầu bằng ký tự kích hoạt công thức Excel (=, +, -, @, tab, CR, hoặc kèm khoảng trắng/xuống dòng phía trước)
  // → gọi csvCell → chèn dấu nháy đơn (') ở đầu để vô hiệu hóa công thức, tránh CSV injection.
  it.each([
    '=1+1',
    '+1',
    '-1',
    '@SUM(A1)',
    '\tx',
    '\rx',
    ' =1+1',
    '\n=1+1',
    '  @SUM(A1)',
  ])('neutralises %j', (value) => {
    expect(csvCell(value)).toBe(`"'${value}"`);
  });
});

// Nhóm test hàm ghép tiêu đề và các dòng dữ liệu thành chuỗi CSV hoàn chỉnh.
describe('toCsv', () => {
  // Đầu vào: 1 cột tiêu đề ('email') và 1 dòng dữ liệu
  // → gọi toCsv → bắt đầu bằng ký tự UTF-8 BOM để Excel nhận đúng UTF-8 và ngăn cách dòng bằng CRLF (\r\n).
  it('starts with a UTF-8 BOM and uses CRLF lines', () => {
    expect(toCsv(['email'], [['an@example.com']])).toBe('﻿"email"\r\n"an@example.com"\r\n');
  });
});

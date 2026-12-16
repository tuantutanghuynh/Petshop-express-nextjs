// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 1/7] Xem: docs/REBUILD_INDEX.md
// Tiện ích xuất file CSV an toàn cho Excel / Google Sheets (chống formula injection và hỗ trợ UTF-8 tiếng Việt).

// Nhận diện ô bắt đầu bằng = + - @ (kể cả sau khoảng trắng/xuống dòng) hoặc tab/xuống dòng để tránh bị chạy thành công thức.
const FORMULA_START = /^(?:\s*[=+\-@]|[\t\r\n])/;

// Escape và bọc ngoặc kép một ô CSV; thêm dấu nháy đơn phía trước nếu có nguy cơ bị hiểu là công thức (VD: email do khách nhập).
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Ghép tiêu đề và các dòng dữ liệu thành chuỗi CSV có sẵn ký tự BOM đầu file để Excel đọc đúng tiếng Việt UTF-8.
export function toCsv(header: string[], rows: string[][]): string {
  return `﻿${[header, ...rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n')}\r\n`;
}

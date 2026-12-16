// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 5/18] Xem: docs/REBUILD_INDEX.md
// Nơi định dạng tập trung cho mọi phản hồi API thành công.
// Giúp toàn bộ endpoint luôn trả về một cấu trúc thống nhất để frontend xử lý nhất quán.

import type { Response } from 'express';

// Gửi phản hồi thành công theo cấu trúc chuẩn `{ data, meta, error: null }`.
// - `data`: dữ liệu chính (endpoint danh sách luôn trả về mảng thuần ở đây).
// - `meta`: thông tin phụ như phân trang (`{ page, pageSize, total }`), tách riêng khỏi `data`.
// - `status`: mã HTTP trả về, mặc định 200.
// Lưu ý: controller bắt buộc gọi hàm này thay vì `res.json()` trực tiếp để tránh lệch định dạng
// làm hỏng cơ chế đọc lỗi `json.error?.message` phía frontend.
export function sendSuccess(
  res: Response,
  data: unknown,
  meta: unknown = null,
  status = 200,
) {
  return res.status(status).json({ data, meta, error: null });
}

export default sendSuccess;

// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 3/18] Xem: docs/REBUILD_INDEX.md
// Các ngưỡng giới hạn tần suất (rate limit) cho API toàn cục (app.ts) và endpoint tạo đơn hàng.
// Cách phân chia bucket theo user/IP xem tại middlewares/rateLimitKeys.ts.

// [Giai đoạn 1 — Khung Express] Cửa sổ thời gian áp dụng rate limit toàn cục: 15 phút.
export const API_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

// [Giai đoạn 1 — Khung Express] Ngưỡng request mỗi 15 phút cho khách hàng, khách vãng lai hoặc token không hợp lệ.
export const API_RATE_LIMIT = 100;

// [Giai đoạn 1 / 12 — Admin Bulk] Ngưỡng request mỗi 15 phút cho admin token hợp lệ (ADR-019): đủ thoải mái để nhập sản phẩm,
// biến thể và ảnh hàng loạt mà không bị chặn, nhưng vẫn giới hạn thiệt hại nếu lộ token.
export const ADMIN_API_RATE_LIMIT = 1000;

// [Giai đoạn 5 — Đặt hàng] Số đơn hàng tối đa một tài khoản được phép đặt trong 1 giờ (routes/order.route.ts).
export const ORDER_CREATE_LIMIT_PER_HOUR = 20;

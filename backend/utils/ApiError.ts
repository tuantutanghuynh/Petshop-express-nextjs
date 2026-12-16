// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 4/18] Xem: docs/REBUILD_INDEX.md
// Lớp lỗi nghiệp vụ chuẩn cho API, phân biệt lỗi chủ đích với lỗi hệ thống bất ngờ.
// Mang đủ mã trạng thái HTTP, mã lỗi ổn định cho frontend và thông điệp hiển thị cho người dùng.

// Khởi tạo lỗi để central error handler chuyển trực tiếp thành HTTP response:
// - `status`: mã HTTP trả về.
// - `code`: mã lỗi SNAKE_CASE cố định giúp frontend rẽ nhánh mà không cần phân tích chuỗi thông báo.
// - `message`: nội dung hiển thị cho người dùng.
// - `details`: dữ liệu bổ sung tuỳ chọn (ví dụ lỗi chi tiết từng trường từ express-validator).
// Kế thừa `Error` và đặt lại prototype để stack trace và kiểm tra `instanceof ApiError` hoạt động
// chính xác — error handler dựa vào `instanceof` để phân biệt lỗi chủ đích với bug nội bộ và quyết
// định có gửi message thật về client hay không.
export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details: unknown = null,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export default ApiError;

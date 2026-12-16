// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Các hàm tiện ích dùng chung cho bộ kiểm thử backend (xác thực JWT và sinh IP giả).
 * Giúp các file test nhanh chóng tạo token hợp lệ, token giả mạo không chữ ký, header Authorization
 * và địa chỉ IP riêng biệt để không bị dính giới hạn tần suất (rate limit) khi gửi nhiều request test.
 */
import jwt from 'jsonwebtoken';

// Khóa bí mật dùng để ký Access Token trong môi trường kiểm thử.
const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET as string;

// Tạo JWT Access Token hợp lệ cho vai trò `admin` hoặc `customer` (mặc định hết hạn sau 15 phút).
export function tokenFor(
  role: 'admin' | 'customer',
  options: jwt.SignOptions = { expiresIn: '15m' },
): string {
  return jwt.sign({ sub: 'user-1', role }, ACCESS_SECRET, options);
}

// Tạo một JWT không có chữ ký với header `alg: 'none'` (kịch bản tấn công giả mạo token kinh điển)
// dùng để kiểm thử xem middleware xác thực có từ chối đúng hay không.
export function unsignedToken(role: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: 'user-1', role })}.`;
}

// Bọc chuỗi token thành object HTTP header `Authorization: Bearer <token>` dùng cho Supertest.
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

// Bộ đếm sinh ra một địa chỉ IP khác nhau sau mỗi lần gọi (thuộc dải `198.18.0.0/15` dành riêng cho kiểm thử).
// Các bộ test validation thường gửi hàng chục request đăng nhập/đăng ký liên tiếp; nếu dùng chung 1 IP
// sẽ bị auth rate limiter chặn (10 request/IP, đã có test riêng ở ratelimit.auth.test.ts) và nhận lỗi 429
// thay vì lỗi 422 mà test đang cần kiểm tra.
let ipSeq = 0;

export function freshIp(): string {
  ipSeq += 1;
  return `198.18.${Math.floor(ipSeq / 250) % 250}.${(ipSeq % 250) + 1}`;
}

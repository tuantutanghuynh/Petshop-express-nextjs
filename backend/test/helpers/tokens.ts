// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ hàm tiện ích tạo các loại JWT Access Token phục vụ kiểm thử xác thực và phân quyền (auth / RBAC).
 * Bao gồm cả token hợp lệ (admin, customer) lẫn các token không hợp lệ (sai secret, đã hết hạn, `alg: none`)
 * để xác minh middleware bảo mật xử lý đúng mọi trường hợp.
 */
import jwt from 'jsonwebtoken';
import { signAccessToken } from '../../services/jwt.service';

// Tạo Access Token hợp lệ với quyền quản trị viên (`admin`) bằng đúng hàm ký của ứng dụng.
export const adminToken = (): string => signAccessToken({ sub: 'admin-id', role: 'admin' });

// Tạo Access Token hợp lệ với quyền khách hàng (`customer`) bằng đúng hàm ký của ứng dụng.
export const customerToken = (): string =>
  signAccessToken({ sub: 'customer-id', role: 'customer' });

// Tạo token giả mạo: payload đúng cấu trúc quyền admin nhưng được ký bằng khóa bí mật khác mà server không biết.
export const forgedToken = (): string =>
  jwt.sign({ sub: 'admin-id', role: 'admin' }, 'some-other-secret', { expiresIn: '15m' });

// Tạo token ký đúng khóa bí mật của server nhưng đã hết hạn từ 10 giây trước (`expiresIn: -10`).
export const expiredToken = (): string =>
  jwt.sign({ sub: 'admin-id', role: 'admin' }, process.env.JWT_ACCESS_SECRET as string, {
    expiresIn: -10,
  });

// Tạo token không chữ ký với `alg: 'none'` (kỹ thuật tấn công bỏ qua kiểm tra chữ ký JWT kinh điển).
export const algNoneToken = (): string => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'admin-id', role: 'admin' })}.`;
};

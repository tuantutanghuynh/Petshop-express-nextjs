// [Giai đoạn 2 — Backend Test: Auth, Phân quyền & Refresh Token Race] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử theo tính chất (Property-based testing với fast-check) cho `jwt.service`.
 * Thay vì chỉ thử vài ví dụ cố định, bộ test sinh ngẫu nhiên hàng trăm chuỗi và payload
 * (cố định seed = 42 để có thể tái lập) nhằm đảm bảo việc ký và xác thực access token luôn an toàn.
 */
import fc from 'fast-check';
import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../services/jwt.service';

// Nhóm kiểm thử các bất biến (properties) của dịch vụ ký/xác thực JWT access token.
describe('jwt.service properties', () => {
  // Bối cảnh: sinh ngẫu nhiên các chuỗi bất kỳ bằng `fc.string()`.
  // Hành động: đưa từng chuỗi vào `verifyAccessToken`.
  // Kỳ vọng: mọi chuỗi ngẫu nhiên đều bị từ chối (ném ngoại lệ), không thể lọt qua xác thực.
  it('never accepts an arbitrary string as an access token', () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        expect(() => verifyAccessToken(input)).toThrow();
      }),
      { seed: 42 },
    );
  });

  // Bối cảnh: sinh ngẫu nhiên cặp `(sub, role)` với `sub` là chuỗi khác rỗng và `role` là 'admin' hoặc 'customer'.
  // Hành động: ký token bằng `signAccessToken` rồi giải mã/xác thực ngược lại bằng `verifyAccessToken`.
  // Kỳ vọng: giá trị `sub` và `role` thu được phải khớp chính xác với dữ liệu ban đầu (tính chất round-trip).
  it('round-trips the subject and role for any payload', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.constantFrom('admin', 'customer'),
        (sub, role) => {
          const decoded = verifyAccessToken(signAccessToken({ sub, role }));

          expect(decoded.sub).toBe(sub);
          expect((decoded as { role: string }).role).toBe(role);
        },
      ),
      { seed: 42 },
    );
  });

  // Bối cảnh: ký một access token cho người dùng mẫu `{ sub: 'u', role: 'customer' }`.
  // Hành động: giải mã payload JWT để đọc thời điểm phát hành (`iat`) và thời điểm hết hạn (`exp`).
  // Kỳ vọng: thời hạn sống của token (`exp - iat`) đúng bằng 15 phút (900 giây).
  it('issues tokens that expire in 15 minutes', () => {
    const { iat, exp } = jwt.decode(
      signAccessToken({ sub: 'u', role: 'customer' }),
    ) as { iat: number; exp: number };

    expect(exp - iat).toBe(15 * 60);
  });
});

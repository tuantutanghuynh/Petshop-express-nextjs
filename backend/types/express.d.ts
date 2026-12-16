// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 2/18] Xem: docs/REBUILD_INDEX.md
// Khai báo mở rộng kiểu Express Request để TypeScript nhận diện các thuộc tính do middleware gắn vào.
// Cung cấp các interface Request chuyên biệt cho controller sau khi đã xác thực người dùng hoặc phân giải thương hiệu.

import type { Request } from 'express';

// Mở rộng kiểu Request toàn cục của Express với `user` và `brand` (tùy chọn).
// Không khai báo ở đây thì mọi controller đọc `req.user` hay `req.brand` sẽ bị báo lỗi thiếu thuộc tính.
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: string };
      brand?: { slug: string; categoryIds: string[] };
    }
  }
}

// Thông tin người dùng đã xác thực gắn trên request bởi middleware auth.
export interface AuthenticatedUser {
  id: string;
  role: string;
}

// Thông tin thương hiệu đã phân giải gắn trên request bởi middleware brand.
export interface ResolvedBrand {
  slug: string;
  categoryIds: string[];
}

// Request đã đảm bảo có thông tin người dùng đăng nhập.
export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}

// Request đã đảm bảo có thông tin thương hiệu.
export interface BrandRequest extends Request {
  brand: ResolvedBrand;
}

// Request đã đảm bảo có cả người dùng đăng nhập lẫn thông tin thương hiệu.
export interface AuthenticatedBrandRequest extends Request {
  user: AuthenticatedUser;
  brand: ResolvedBrand;
}

export {};

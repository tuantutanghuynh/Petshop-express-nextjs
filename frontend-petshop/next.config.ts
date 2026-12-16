// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 2/11] Xem: docs/REBUILD_INDEX.md
// Cấu hình Next.js cho ứng dụng storefront và trang quản trị:
// thiết lập nguồn ảnh hợp lệ, tắt header X-Powered-By, gắn security headers và chặn index ngoài production.

import type { NextConfig } from 'next';
import { securityHeaders } from './lib/securityHeaders';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    remotePatterns: [
      // Ảnh upload cũ do server Express phục vụ ở môi trường dev; không bao giờ bật trên production.
      ...(process.env.APP_ENV === 'production'
        ? []
        : [
            {
              protocol: 'http' as const,
              hostname: 'localhost',
              port: '4000',
              pathname: '/uploads/**',
            },
          ]),
      // Ảnh upload mới (multer → Cloudinary). Cần giữ đồng bộ với hàm imageSrc() trong lib/storefront.ts.
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
        pathname: '/**',
      },
    ],
  },
  // Gắn security headers và chặn công cụ tìm kiếm index mọi môi trường khác production (local, staging, Vercel preview).
  // Dùng HTTP header phủ toàn bộ response vì metadata `robots` ở từng trang con sẽ ghi đè cấu hình của layout.
  // Lưu ý: APP_ENV phải được thiết lập ở cả lúc build VÀ lúc start (production đặt APP_ENV=production).
  async headers() {
    const noindex =
      process.env.APP_ENV === 'production'
        ? []
        : [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];

    return [
      {
        source: '/:path*',
        headers: [
          ...securityHeaders(process.env.NODE_ENV === 'development'),
          ...noindex,
        ],
      },
    ];
  },
};

export default nextConfig;

// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Cấu hình quy tắc robots.txt cho khu vực công khai và riêng tư của website.

import type { MetadataRoute } from 'next';

// Các khu vực riêng tư chứa dữ liệu theo từng người dùng, không có giá trị trên kết quả tìm kiếm.
// Lưu ý: disallow chỉ chặn bot thu thập dữ liệu; mỗi trang trong danh sách này vẫn phải gắn
// `robots: { index: false }` vì URL bị chặn vẫn có thể bị lập chỉ mục không nội dung nếu có link trỏ tới.
export const PRIVATE_PATHS = [
  '/admin', // [Giai đoạn 12] Khu vực quản trị
  '/api', // [Giai đoạn 8] Các route BFF nội bộ
  // [Giai đoạn 10] Luồng mua sắm, tài khoản & tìm kiếm nội bộ
  '/gio-hang',
  '/dat-hang',
  '/tai-khoan',
  '/dang-nhap',
  '/dang-ky',
  '/quen-mat-khau',
  '/dat-lai-mat-khau',
  // [Giai đoạn 11] Xác nhận / hủy nhận bản tin qua email
  '/xac-nhan-dang-ky',
  '/huy-dang-ky',
  '/tim-kiem',
];

// Tạo đối tượng cấu hình robots.txt.
// Cho phép mọi crawler truy cập (kể cả bot tìm kiếm và huấn luyện AI) — đây là quyết định
// nghiệp vụ ghi nhận tại ADR-001; nếu muốn thay đổi cần mở ADR mới.
// Không bao giờ chặn /_next/ vì máy tìm kiếm cần tải CSS và JS tại đây để render trang.
export function buildRobots(base: string): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: PRIVATE_PATHS,
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}

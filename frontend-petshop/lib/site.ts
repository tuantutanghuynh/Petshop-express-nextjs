// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 3/11] Xem: docs/REBUILD_INDEX.md
// Thông tin nhận diện thương hiệu và các hàm tạo URL tuyệt đối cho toàn bộ ứng dụng.
// Gom về một nơi để tên thương hiệu đồng nhất (title, Open Graph, JSON-LD, footer) và mọi URL đều lấy từ NEXT_PUBLIC_SITE_URL thay vì domain demo cũ.

// Theo Brand guide v1.0 (2026-11, ADR-023): tên thương hiệu là "Woofle & Meowcaron",
// còn "Siêu thị của chó mèo" là tagline đi kèm logo và xuất hiện trong tiêu đề để hỗ trợ tìm kiếm.
export const SITE_NAME = 'Woofle & Meowcaron';
export const SITE_TAGLINE = 'Siêu thị của chó mèo';

// Tiêu đề mặc định của trang chủ: tên thương hiệu, tagline và nhóm từ khóa sản phẩm chính.
export const HOME_TITLE = `${SITE_NAME} – ${SITE_TAGLINE}: pate, thức ăn, phụ kiện`;
export const SITE_DESCRIPTION =
  'Thức ăn, pate, phụ kiện cho chó mèo và kiến thức chăm sóc, dinh dưỡng, sức khoẻ thú cưng từ người nuôi thật.';

// Slug thương hiệu mà frontend này phục vụ; gửi qua header X-Brand-Slug cho giỏ hàng, đơn hàng, báo giá và làm slug danh mục gốc.
export const BRAND_SLUG = process.env.NEXT_PUBLIC_BRAND_SLUG || 'petshop';

const DEV_SITE_URL = 'http://localhost:3000';

// Trả về URL gốc của website (không có dấu "/" ở cuối).
// Ngoài production sẽ dùng localhost để chạy dev không cần cấu hình; trên production bắt buộc phải khai báo NEXT_PUBLIC_SITE_URL để tránh lỗi canonical/OG/sitemap.
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) {
    if (process.env.APP_ENV === 'production') {
      throw new Error(
        'NEXT_PUBLIC_SITE_URL must be set for a production build (e.g. https://tupetshop.vn)',
      );
    }
    return DEV_SITE_URL;
  }

  if (!/^https?:\/\//i.test(raw)) {
    throw new Error(`NEXT_PUBLIC_SITE_URL must start with http:// or https:// (got "${raw}")`);
  }

  return raw.replace(/\/+$/, '');
}

// Ghép đường dẫn tương đối thành URL tuyệt đối dựa trên siteUrl().
export function absoluteUrl(path: string): string {
  return `${siteUrl()}/${path.replace(/^\/+/, '')}`;
}

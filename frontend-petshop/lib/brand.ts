// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 3/11] Xem: docs/REBUILD_INDEX.md
// Đường dẫn và kích thước chuẩn các tệp logo từ bộ nhận diện thương hiệu
// (docs/brand/woofle-meowcaron-brand-kit, hướng dẫn v1.0), phục vụ từ thư mục public/.
// Lưu ý thương hiệu: sử dụng đúng nguyên bản — không đổi màu, kéo giãn, xoay, đổ bóng hay gõ lại
// tên bằng font khác. Kích thước width/height lấy theo đúng viewBox của tệp để luôn giữ đúng tỷ lệ.

export const BRAND_LOGO = {
  // Logo ngang chính kèm dòng "Siêu thị của chó mèo": dùng trên nền sáng (header, footer).
  horizontal: '/brand/logo-ngang.svg',
  // Phiên bản trắng đơn sắc: dùng trên nền tối (sidebar trang quản trị).
  horizontalWhite: '/brand/logo-ngang-1-mau-trang.svg',
  // Biểu tượng chó + mèo trong ô màu cyan, dùng nơi quá hẹp để hiển thị tên (header điện thoại).
  icon: '/brand/logo-icon.svg',
  // Biểu tượng dạng ảnh PNG cho JSON-LD vì công cụ tìm kiếm yêu cầu PNG/JPG thay vì SVG.
  iconPng: '/brand/logo-icon-512.png',
} as const;

// Kích thước viewBox gốc của từng biến thể logo để trình duyệt co giãn đúng tỷ lệ.
export const LOGO_HORIZONTAL_SIZE = { width: 728, height: 120 } as const;
export const LOGO_HORIZONTAL_WHITE_SIZE = { width: 726, height: 120 } as const;
export const LOGO_ICON_SIZE = { width: 368, height: 240 } as const;

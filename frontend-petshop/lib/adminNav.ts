// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Cấu hình thanh điều hướng bên trái của trang quản trị theo thứ tự wireframe (design/wireframes/layout.js).
// Cờ `ready: false` đánh dấu trang chưa hoàn thiện (hiện nhãn "Sắp có", không tạo link để tránh vào 404).

export type AdminNavItem = {
  href: string;
  label: string;
  icon: string;
  ready: boolean;
};

// Danh sách các mục menu chính trong khu vực quản trị.
export const ADMIN_NAV: AdminNavItem[] = [
  { href: '/admin', label: 'Tổng quan', icon: '◧', ready: true },
  { href: '/admin/don-hang', label: 'Đơn hàng', icon: '🧾', ready: true },
  { href: '/admin/bao-gia', label: 'Yêu cầu báo giá', icon: '☎', ready: true },
  { href: '/admin/san-pham', label: 'Sản phẩm', icon: '📦', ready: true },
  { href: '/admin/danh-muc', label: 'Danh mục & thông số', icon: '🗂', ready: true },
  { href: '/admin/posts', label: 'Bài viết', icon: '📝', ready: true },
  { href: '/admin/gallery', label: 'Thư viện ảnh', icon: '🖼', ready: true },
  { href: '/admin/lien-he', label: 'Tin nhắn liên hệ', icon: '✉', ready: true },
  { href: '/admin/dang-ky-nhan-tin', label: 'Đăng ký nhận tin', icon: '📮', ready: true },
  { href: '/admin/ban-tin', label: 'Bản tin', icon: '📣', ready: true },
  { href: '/admin/danh-gia', label: 'Đánh giá', icon: '★', ready: true },
  { href: '/admin/cau-hinh', label: 'Cấu hình trang chủ', icon: '⚙', ready: true },
];

// Tìm mục menu đang hoạt động theo pathname hiện tại.
// Riêng /admin chỉ khớp chính xác chính nó; các mục khác khớp cả trang con (vd: /admin/posts/new → Bài viết).
export function activeNavItem(pathname: string): AdminNavItem | undefined {
  return ADMIN_NAV.find((i) => (
    i.href === '/admin'
      ? pathname === '/admin'
      : pathname === i.href || pathname.startsWith(`${i.href}/`)
  ));
}

// Kiểm tra một đường dẫn điều hướng trong admin đã sẵn sàng sử dụng hay chưa.
export const isNavReady = (href: string) =>
  ADMIN_NAV.some((i) => i.href === href && i.ready);

// Tên sự kiện trình duyệt được phát khi một thao tác làm thay đổi số đếm badge trên menu (vd: duyệt đánh giá),
// giúp khung giao diện admin tải lại số lượng badge ngay lập tức thay vì chờ chuyển trang.
export const ADMIN_BADGES_CHANGED = 'admin:badges-changed';

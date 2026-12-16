// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 1/4] Xem: docs/REBUILD_INDEX.md
// Các React hook đọc trạng thái trình duyệt (reduced motion, tab ẩn/hiện) bằng useSyncExternalStore thay cho setState trong useEffect.
// Phía server luôn trả về giá trị mặc định false, sau đó client tự đồng bộ lại ngay khi hydrate.

import { useSyncExternalStore } from 'react';

// Tạo hàm đăng ký lắng nghe thay đổi của một CSS media query.
function subscribeMedia(query: string) {
  return (onChange: () => void) => {
    const m = window.matchMedia(query);
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  };
}

const REDUCED = '(prefers-reduced-motion: reduce)';
const subscribeReduced = subscribeMedia(REDUCED);

// Kiểm tra người dùng có bật chế độ giảm hiệu ứng chuyển động trên hệ thống hay không.
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

// Đăng ký lắng nghe sự kiện khi tab trình duyệt chuyển giữa trạng thái ẩn và hiển thị.
const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
};

// Theo dõi xem tab hiện tại có đang bị ẩn hay không (document.hidden).
export function useDocumentHidden(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false,
  );
}

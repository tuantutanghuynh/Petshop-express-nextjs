// Trang chuyển hướng từ đường dẫn cũ /admin/gallery/new sang /admin/gallery/moi.
import { redirect } from 'next/navigation';

// Form thêm ảnh đã chuyển sang /admin/gallery/moi (đường dẫn tiếng Việt giống
// /admin/san-pham/moi); giữ route này để các liên kết và bookmark cũ vẫn truy cập được.
export default function OldNewGalleryItemPage() {
  redirect('/admin/gallery/moi');
}

// Route tương thích ngược để chuyển hướng đường dẫn tạo bài viết cũ sang đường dẫn mới.

import { redirect } from 'next/navigation';

// Biểu mẫu viết bài đã chuyển sang /admin/posts/moi (đường dẫn tiếng Việt, giống
// /admin/san-pham/moi); giữ route này để các liên kết và bookmark cũ vẫn truy cập được.
export default function OldNewPostPage() {
  redirect('/admin/posts/moi');
}

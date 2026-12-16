// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Hỗ trợ làm mới cache trang storefront sau khi admin lưu thay đổi dữ liệu.

import { sharedRefresh } from './bffClient';

// Gọi POST /api/revalidate để xoá cache các tag trang bán hàng tương ứng (route này tự kiểm tra
// session cookie thuộc quyền admin với backend — ADR-029).
// Thường được gọi ngay sau một authFetch thành công, nhưng access cookie vẫn có thể hết hạn
// ở giữa chừng (upload ảnh, lưu chậm): khi đó sẽ làm mới phiên qua hàng đợi chung rồi gọi lại 1 lần.
// Nếu thất bại chỉ ghi cảnh báo vì bản thân dữ liệu đã lưu thành công và cache sẽ tự hết hạn sau 5 phút.
export async function revalidateStorefront(
  tags: Array<'blog' | 'gallery' | 'products' | 'categories' | 'settings' | 'reviews'>,
): Promise<void> {
  try {
    const send = () =>
      fetch('/api/revalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ tags }),
      });

    let res = await send();

    // Nếu gặp 401/403 do cookie vừa hết hạn, thử refresh phiên dùng chung rồi gửi lại một lần.
    if ((res.status === 401 || res.status === 403) && (await sharedRefresh())) {
      res = await send();
    }

    if (!res.ok) {
      console.warn('revalidateStorefront: refresh refused', res.status);
    }
  } catch (err) {
    console.warn('revalidateStorefront: refresh failed', err);
  }
}

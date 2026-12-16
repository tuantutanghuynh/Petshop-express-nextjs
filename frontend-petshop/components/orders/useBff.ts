'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Hook gọi API BFF dạng GET và chuẩn hoá trạng thái tải, hết phiên, lỗi và dữ liệu trả về.

import { useEffect, useState } from 'react';
import { bffFetch, type BffError } from '../../lib/bffClient';
import type { PageMeta } from '../../lib/types';

// Kiểu trạng thái chuẩn hoá cho dữ liệu tải bất đồng bộ từ BFF.
export type Loadable<T> =
  | { state: 'loading' }
  | { state: 'signedOut' }
  | { state: 'error'; error: BffError }
  | { state: 'ready'; data: T; total?: number };

// Gửi yêu cầu GET tới tài nguyên BFF sau khi mount. State chỉ đổi khi có phản hồi,
// đồng thời bỏ qua kết quả của `path` cũ hoặc sau khi unmount để tránh race condition.
export function useBffResource<T>(path: string): Loadable<T> {
  const [result, setResult] = useState<{ path: string; value: Loadable<T> } | null>(null);

  useEffect(() => {
    let active = true;

    bffFetch<T>(path).then((res) => {
      // Bỏ qua phản hồi nếu component đã unmount hoặc `path` đã thay đổi.
      if (!active) {
        return;
      }

      let value: Loadable<T>;
      if (res.ok) {
        value = {
          state: 'ready',
          data: res.data,
          total: (res.meta as PageMeta | undefined)?.total,
        };
      } else if (res.error.code === 'UNAUTHENTICATED' || res.error.code === 'ACCESS_EXPIRED') {
        value = { state: 'signedOut' };
      } else {
        value = { state: 'error', error: res.error };
      }

      setResult({ path, value });
    });

    return () => {
      active = false;
    };
  }, [path]);

  // Nếu chưa có kết quả khớp với `path` hiện tại thì trả về trạng thái đang tải.
  return result && result.path === path ? result.value : { state: 'loading' };
}

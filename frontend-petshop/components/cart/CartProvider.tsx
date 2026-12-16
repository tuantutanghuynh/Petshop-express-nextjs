'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Context và Provider quản lý trạng thái giỏ hàng dùng chung cho toàn bộ tab cửa hàng:
// badge ở header, thanh điều hướng dưới, nút thêm vào giỏ và trang giỏ hàng đều đọc từ đây để luôn đồng bộ.
// Sau mỗi thay đổi đều tải lại giỏ từ backend (không cập nhật đoán trước) để giá, tồn kho và cảnh báo luôn chuẩn.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { bffFetch, type BffError, type BffResponse } from '../../lib/bffClient';
import type { Cart } from '../../lib/types';

export type CartStatus = 'loading' | 'signedOut' | 'ready' | 'error';

type Result = { ok: true } | { ok: false; error: BffError };

// failed: danh sách variantId không thêm được vào giỏ.
type AddManyResult = { signedOut: boolean; failed: string[] };

// Bản nháp địa chỉ giao hàng đang nhập ở /dat-hang, giữ tạm khi khách quay lại giỏ để xử lý hàng hết.
// Chỉ lưu trong bộ nhớ RAM và tự xoá khi kết thúc phiên (an toàn trên máy dùng chung).
export type CheckoutDraft = {
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
  note: string;
};

type CartContextValue = {
  status: CartStatus;
  cart: Cart | null;
  reload: () => Promise<void>;
  addItem: (variantId: string, quantity: number) => Promise<Result>;
  addItems: (variantIds: string[]) => Promise<AddManyResult>;
  updateQuantity: (lineId: string, quantity: number) => Promise<Result>;
  removeItem: (lineId: string) => Promise<Result>;
  logout: () => Promise<void>;
  checkoutDraft: CheckoutDraft | null;
  setCheckoutDraft: (draft: CheckoutDraft | null) => void;
};

const CartContext = createContext<CartContextValue | null>(null);

const isSignedOut = (code: string) => code === 'UNAUTHENTICATED' || code === 'ACCESS_EXPIRED';

// Quy đổi phản hồi từ GET /api/cart sang trạng thái giỏ hàng.
// Lưu ý: khách chưa đăng nhập sẽ nhận 200 kèm data: null chứ không phải lỗi 401.
function stateFrom(res: BffResponse<Cart | null>): { status: CartStatus; cart: Cart | null } {
  if (res.ok) {
    return res.data ? { status: 'ready', cart: res.data } : { status: 'signedOut', cart: null };
  }

  return { status: isSignedOut(res.error.code) ? 'signedOut' : 'error', cart: null };
}

// Provider bao bọc ứng dụng để cung cấp dữ liệu và các thao tác giỏ hàng qua Context.
export function CartProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<CartStatus>('loading');
  const [cart, setCart] = useState<Cart | null>(null);
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft | null>(null);

  const apply = useCallback((res: BffResponse<Cart | null>) => {
    const next = stateFrom(res);
    setCart(next.cart);
    setStatus(next.status);

    // Xoá bản nháp địa chỉ ngay khi phát hiện phiên đã đăng xuất.
    if (next.status === 'signedOut') {
      setCheckoutDraft(null);
    }
  }, []);

  // Chống race condition: chỉ áp dụng kết quả của lượt tải mới nhất.
  // Nếu hai thao tác liên tiếp gọi tải giỏ, phản hồi cũ có thể về sau và ghi đè số lượng mới.
  const newest = useRef(0);
  const reload = useCallback(async () => {
    const mine = (newest.current += 1);
    const res = await bffFetch<Cart | null>('/api/cart');

    if (mine === newest.current) {
      apply(res);
    }
  }, [apply]);

  // Tải giỏ hàng lần đầu sau khi mount: cookie là httpOnly nên HTML render từ server chưa biết giỏ hàng.
  // Tăng biến đếm khi unmount để bỏ qua phản hồi về muộn.
  useEffect(() => {
    void reload();
    return () => {
      newest.current += 1;
    };
  }, [reload]);

  // Gửi thay đổi giỏ hàng (thêm/sửa/xoá) rồi tải lại giỏ mới nhất từ backend.
  const mutate = useCallback(
    async (
      path: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body?: unknown,
    ): Promise<Result> => {
      const res = await bffFetch(path, { method, body });

      if (!res.ok && isSignedOut(res.error.code)) {
        setStatus('signedOut');
      }

      await reload();
      return res.ok ? { ok: true } : { ok: false, error: res.error };
    },
    [reload],
  );

  // Thêm mỗi biến thể 1 sản phẩm (dùng cho mục "Thường mua kèm").
  // Gọi riêng từng món để một món hết hàng không chặn các món còn lại,
  // và chỉ gọi reload giỏ 1 lần ở cuối để giảm thời gian chờ.
  const addItems = useCallback(
    async (variantIds: string[]): Promise<AddManyResult> => {
      const failed: string[] = [];
      let signedOut = false;

      for (const variantId of variantIds) {
        const res = await bffFetch('/api/cart/items', {
          method: 'POST',
          body: { variantId, quantity: 1 },
        });

        if (res.ok) {
          continue;
        }

        if (isSignedOut(res.error.code)) {
          signedOut = true;
          setStatus('signedOut');
          break;
        }

        failed.push(variantId);
      }

      await reload();
      return { signedOut, failed };
    },
    [reload],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      status,
      cart,
      reload,
      addItem: (variantId, quantity) => mutate('/api/cart/items', 'POST', { variantId, quantity }),
      addItems,
      updateQuantity: (lineId, quantity) =>
        mutate(`/api/cart/items/${encodeURIComponent(lineId)}`, 'PATCH', { quantity }),
      removeItem: (lineId) => mutate(`/api/cart/items/${encodeURIComponent(lineId)}`, 'DELETE'),
      logout: async () => {
        await bffFetch('/api/auth/logout', { method: 'POST' });
        setCheckoutDraft(null);
        await reload();
      },
      checkoutDraft,
      setCheckoutDraft,
    }),
    [status, cart, reload, mutate, addItems, checkoutDraft],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

// Hook lấy trạng thái và các hàm thao tác giỏ hàng từ CartContext.
export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used inside <CartProvider>');
  }

  return ctx;
}

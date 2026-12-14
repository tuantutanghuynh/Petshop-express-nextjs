'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { bffFetch, type BffError, type BffResponse } from '../../lib/bffClient';
import type { Cart } from '../../lib/types';

// One cart for the whole storefront tab: the header badge, the bottom tab bar, the add-to-cart
// button and the cart page all read it from here, so they never disagree. After every change the
// cart is reloaded from the backend (no optimistic guessing): prices, stock and warnings are the
// backend's to compute.

export type CartStatus = 'loading' | 'signedOut' | 'ready' | 'error';
type Result = { ok: true } | { ok: false; error: BffError };
type AddManyResult = { signedOut: boolean; failed: string[] }; // failed: variant ids not added

// The delivery address being typed on /dat-hang, kept while the customer goes back to the cart to
// fix a sold-out item. In memory only, and dropped when the session ends (shared computers).
export type CheckoutDraft = { fullName: string; phone: string; addressLine: string; city: string; note: string };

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

// GET /api/cart answers a visitor without a session with 200 and data: null (not a 401).
function stateFrom(res: BffResponse<Cart | null>): { status: CartStatus; cart: Cart | null } {
  if (res.ok) return res.data ? { status: 'ready', cart: res.data } : { status: 'signedOut', cart: null };
  return { status: isSignedOut(res.error.code) ? 'signedOut' : 'error', cart: null };
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<CartStatus>('loading');
  const [cart, setCart] = useState<Cart | null>(null);
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft | null>(null);

  const apply = useCallback((res: BffResponse<Cart | null>) => {
    const next = stateFrom(res);
    setCart(next.cart);
    setStatus(next.status);
    if (next.status === 'signedOut') setCheckoutDraft(null);
  }, []);

  // Only the answer to the newest read is shown: two quick changes read the cart twice, and the first
  // answer may arrive last, with the old quantity.
  const newest = useRef(0);
  const reload = useCallback(async () => {
    const mine = (newest.current += 1);
    const res = await bffFetch<Cart | null>('/api/cart');
    if (mine === newest.current) apply(res);
  }, [apply]);

  // First load after mount: the cookies are httpOnly, so the server-rendered HTML cannot know the
  // cart. State is set only when the response arrives, and ignored if the provider unmounted.
  useEffect(() => {
    void reload();
    return () => {
      newest.current += 1;
    };
  }, [reload]);

  const mutate = useCallback(
    async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<Result> => {
      const res = await bffFetch(path, { method, body });
      if (!res.ok && isSignedOut(res.error.code)) setStatus('signedOut');
      await reload();
      return res.ok ? { ok: true } : { ok: false, error: res.error };
    },
    [reload],
  );

  // One of each variant ("Thường mua kèm"). One call per item, so a sold-out one does not stop the
  // others, but the cart is read once at the end: a read after every item doubled the waiting time.
  const addItems = useCallback(
    async (variantIds: string[]): Promise<AddManyResult> => {
      const failed: string[] = [];
      let signedOut = false;
      for (const variantId of variantIds) {
        const res = await bffFetch('/api/cart/items', { method: 'POST', body: { variantId, quantity: 1 } });
        if (res.ok) continue;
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
      updateQuantity: (lineId, quantity) => mutate(`/api/cart/items/${encodeURIComponent(lineId)}`, 'PATCH', { quantity }),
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

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  return ctx;
}

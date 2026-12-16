'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Nút thao tác nhanh ở góc thẻ sản phẩm (thêm vào giỏ, chọn phân loại hoặc hỏi báo giá).

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import type { QuoteItem } from '../../lib/quoteList';
import { useCart } from '../cart/CartProvider';
import { AskQuoteButton } from '../quote/AskQuoteButton';

type Props = {
  productName: string;
  href: string;
  variantId: string | null;
  isOutOfStock: boolean;
  quoteItem: Omit<QuoteItem, 'quantity'>;
};

// Nút hành động góc dưới thẻ sản phẩm: 🛒 thêm thẳng sản phẩm 1 phân loại vào giỏ;
// "›" mở trang chi tiết khi cần chọn phân loại; "Hỏi giá" khi hết hàng.
// Đặt z-10 để nổi lên trên liên kết phủ toàn thẻ, tạo vùng bấm độc lập.
export function CardAction({
  productName,
  href,
  variantId,
  isOutOfStock,
  quoteItem,
}: Props) {
  const { status, addItem } = useCart();
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<'idle' | 'adding' | 'added' | 'failed'>('idle');
  const square =
    'relative z-10 grid size-11 shrink-0 place-items-center rounded-card text-lg font-bold';

  if (isOutOfStock) {
    return <AskQuoteButton item={quoteItem} variant="chip" />;
  }

  if (!variantId) {
    return (
      <Link
        href={href}
        aria-label={`Chọn phân loại: ${productName}`}
        className={`${square} bg-brand-ink text-white`}
      >
        ›
      </Link>
    );
  }

  // Thêm 1 sản phẩm vào giỏ; chuyển sang trang đăng nhập nếu chưa đăng nhập hoặc hết phiên.
  async function add() {
    if (status === 'signedOut') {
      router.push(`/dang-nhap?next=${encodeURIComponent(pathname)}`);
      return;
    }

    setState('adding');
    const res = await addItem(variantId as string, 1);
    setState(res.ok ? 'added' : 'failed');

    if (
      !res.ok &&
      (res.error.code === 'UNAUTHENTICATED' || res.error.code === 'ACCESS_EXPIRED')
    ) {
      router.push(`/dang-nhap?next=${encodeURIComponent(pathname)}`);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void add()}
        disabled={state === 'adding' || status === 'loading'}
        aria-label={`Thêm vào giỏ: ${productName}`}
        className={`${square} bg-brand-ink text-white disabled:opacity-60`}
      >
        <span aria-hidden="true">{state === 'added' ? '✓' : '🛒'}</span>
      </button>
      <span role="status" className="sr-only">
        {state === 'added'
          ? `Đã thêm ${productName} vào giỏ`
          : state === 'failed'
            ? 'Chưa thêm được, vui lòng thử lại'
            : ''}
      </span>
    </>
  );
}

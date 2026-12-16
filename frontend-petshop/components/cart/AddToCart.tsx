'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 3/5] Xem: docs/REBUILD_INDEX.md
// Component chọn số lượng và nút "Thêm vào giỏ" cho sản phẩm đang xem.

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { maxQuantity } from '../../lib/cart';
import { QuantityStepper } from '../ui/QuantityStepper';
import { StickyActionBar } from '../ui/StickyActionBar';
import { useCart } from './CartProvider';

type Props = {
  variantId: string;
  available: number;
  priceLabel: string;
};

// Bộ chọn số lượng và nút "Thêm vào giỏ" cho biến thể đã chọn ở VariantPicker.
// Khách chưa đăng nhập sẽ được chuyển sang trang đăng nhập rồi quay lại trang này.
// Tồn kho thực tế sẽ được backend kiểm tra lại ở bước đặt hàng.
export function AddToCart({ variantId, available, priceLabel }: Props) {
  const { status, addItem } = useCart();
  const router = useRouter();
  const pathname = usePathname();
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isOut = available <= 0;

  // Thanh thao tác cố định trên điện thoại chỉ hiện khi nút thêm vào giỏ chính đã cuộn khuất,
  // tránh hiển thị cùng lúc hai nút giống nhau trên màn hình.
  const inlineRef = useRef<HTMLDivElement>(null);
  const [inlineVisible, setInlineVisible] = useState(true);

  useEffect(() => {
    const el = inlineRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(([entry]) => setInlineVisible(entry.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Xử lý bấm nút thêm vào giỏ: kiểm tra đăng nhập, gọi API và cập nhật thông báo trạng thái.
  async function onAdd() {
    if (status === 'signedOut') {
      router.push(`/dang-nhap?next=${encodeURIComponent(pathname)}`);
      return;
    }

    setPending(true);
    setMessage(null);
    const res = await addItem(variantId, Math.min(quantity, maxQuantity(available)));
    setPending(false);

    if (res.ok) {
      setMessage({ ok: true, text: 'Đã thêm vào giỏ hàng.' });
    } else if (res.error.code === 'UNAUTHENTICATED' || res.error.code === 'ACCESS_EXPIRED') {
      router.push(`/dang-nhap?next=${encodeURIComponent(pathname)}`);
    } else {
      setMessage({ ok: false, text: res.error.message ?? 'Chưa thêm được, vui lòng thử lại.' });
    }
  }

  if (isOut) {
    return (
      <button
        type="button"
        disabled
        className="min-h-12 w-full rounded-full bg-surface-alt px-6 font-bold text-muted sm:w-auto"
      >
        Tạm hết hàng
      </button>
    );
  }

  return (
    <div ref={inlineRef} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <QuantityStepper
          label="Số lượng"
          value={quantity}
          max={maxQuantity(available)}
          onChange={setQuantity}
          disabled={pending}
        />
        <button
          type="button"
          onClick={() => void onAdd()}
          disabled={pending || status === 'loading'}
          // Giữ nút trên 1 dòng ở màn hình 320px: cạnh bộ chọn số lượng chỉ còn ~156px,
          // nếu dùng px-6 thì chữ trên nút sẽ bị xuống dòng.
          className="min-h-12 flex-1 rounded-full bg-brand-ink px-4 font-bold whitespace-nowrap text-white hover:bg-brand-deep disabled:opacity-60 sm:flex-none sm:px-6"
        >
          {pending ? 'Đang thêm…' : 'Thêm vào giỏ'}
        </button>
      </div>

      {message && (
        <p role="status" className={`text-sm ${message.ok ? 'text-brand-ink' : 'text-pink-ink'}`}>
          {message.text}{' '}
          {message.ok && (
            <Link href="/gio-hang" className="inline-flex min-h-11 items-center font-bold underline">
              Xem giỏ hàng
            </Link>
          )}
        </p>
      )}

      {!inlineVisible && (
        <StickyActionBar label="Thêm vào giỏ">
          <span className="font-extrabold text-ink tabular-nums">{priceLabel}</span>
          <button
            type="button"
            onClick={() => void onAdd()}
            disabled={pending || status === 'loading'}
            className="min-h-12 rounded-full bg-brand-ink px-6 font-bold text-white disabled:opacity-60"
          >
            {pending ? 'Đang thêm…' : `Thêm ${quantity > 1 ? `${quantity} ` : ''}vào giỏ`}
          </button>
        </StickyActionBar>
      )}
    </div>
  );
}

'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Component trang đặt hàng: nhập địa chỉ giao hàng, chọn phương thức thanh toán và xác nhận tạo đơn.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bffFetch } from '../../lib/bffClient';
import { cartCount, lineIssue, variantLabel } from '../../lib/cart';
import { fieldErrors, focusFirstError, type FieldErrors } from '../../lib/forms';
import { newIdempotencyKey, validateCheckout, type BankInfo } from '../../lib/orders';
import { formatVnd } from '../../lib/storefront';
import type { Order } from '../../lib/types';
import { useCart, type CheckoutDraft } from '../cart/CartProvider';
import { SignInRedirect } from '../orders/SignInRedirect';
import { EmptyState } from '../ui/EmptyState';
import { FormAlert } from '../ui/FormAlert';
import { StickyActionBar } from '../ui/StickyActionBar';
import { TextField } from '../ui/TextField';

type Method = 'COD' | 'BANK_TRANSFER';

// Các mã lỗi cho biết giỏ hàng đã thay đổi từ phía máy chủ: cần quay lại giỏ để điều chỉnh thay vì sửa form.
const CART_PROBLEMS = new Set([
  'OUT_OF_STOCK',
  'PRODUCT_UNAVAILABLE',
  'CART_EMPTY',
  'ORDER_TOO_LARGE',
]);

// Đọc các trường địa chỉ giao hàng từ form để lưu bản nháp hoặc kiểm tra hợp lệ.
function readAddress(form: HTMLFormElement): CheckoutDraft {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? '');

  return {
    fullName: text('fullName'),
    phone: text('phone'),
    addressLine: text('addressLine'),
    city: text('city'),
    note: text('note'),
  };
}

// Giao diện đặt hàng hoàn chỉnh kèm xác thực form, lưu nháp địa chỉ và chống gửi trùng đơn.
export function CheckoutView({ bank }: { bank: BankInfo | null }) {
  const { status, cart, reload, checkoutDraft, setCheckoutDraft } = useCart();
  const router = useRouter();

  // Dùng chung một khoá cho phiên đặt hàng này (lib/orders.ts) để bấm gửi hai lần không tạo hai đơn.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [method, setMethod] = useState<Method>('COD');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState<{ text: string; cart: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [placed, setPlaced] = useState(false);
  const alertBox = useRef<HTMLDivElement>(null);

  // Trên điện thoại vùng thông báo nằm phía trên màn hình khi ngón tay ở nút gửi: focus để cuộn lên lỗi.
  useEffect(() => {
    if (alert) {
      alertBox.current?.focus();
    }
  }, [alert]);

  // Kiểm tra trạng thái đặt thành công trước: lúc này giỏ đã trống nên tránh nháy "Giỏ hàng đang trống".
  if (placed) {
    return <p role="status" className="font-bold text-ink">Đặt hàng thành công. Đang mở đơn hàng…</p>;
  }

  if (status === 'loading') {
    return (
      <div
        aria-busy="true"
        aria-label="Đang tải"
        className="h-40 animate-pulse rounded-card bg-surface-alt"
      />
    );
  }

  if (status === 'signedOut') {
    return <SignInRedirect next="/dat-hang" />;
  }

  if (status === 'error' || !cart) {
    return <EmptyState tone="error" message="Chưa tải được giỏ hàng. Vui lòng tải lại trang." />;
  }

  if (cart.items.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <EmptyState message="Giỏ hàng đang trống." />
        <Link
          href="/"
          className="inline-flex min-h-11 items-center font-bold text-brand-ink underline"
        >
          Tiếp tục mua sắm
        </Link>
      </div>
    );
  }

  // Sản phẩm hết hàng sẽ chặn đặt đơn nhưng vẫn giữ nguyên form vì khách có thể đã nhập sẵn địa chỉ.
  const blocked = cart.hasIssues;
  const problem =
    alert ??
    (blocked
      ? { text: 'Một số sản phẩm trong giỏ đã hết hoặc không đủ hàng.', cart: true }
      : null);

  // Kiểm tra dữ liệu địa chỉ, gửi yêu cầu tạo đơn có Idempotency-Key và xử lý phản hồi từ máy chủ.
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Lưu tham chiếu form trước khi await vì event.currentTarget sẽ thành null sau await.
    const formEl = event.currentTarget;

    // Chặn trường hợp nhấn Enter trong ô nhập liệu vẫn submit dù nút đặt hàng đang bị khoá.
    if (blocked) {
      return;
    }

    const values = readAddress(formEl);
    setCheckoutDraft(values);
    const clientErrors = validateCheckout(values);
    setErrors(clientErrors);
    setAlert(null);

    if (Object.keys(clientErrors).length > 0) {
      focusFirstError(formEl, clientErrors);
      return;
    }

    setSubmitting(true);
    const res = await bffFetch<Order>('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        paymentMethod: method,
        shippingAddress: {
          fullName: values.fullName.trim(),
          phone: values.phone.replace(/[\s.-]/g, ''),
          addressLine: values.addressLine.trim(),
          city: values.city.trim(),
        },
        note: values.note.trim() || null,
      },
    });

    if (res.ok) {
      setPlaced(true);
      setCheckoutDraft(null);
      router.replace(`/tai-khoan/don-hang/${encodeURIComponent(res.data.code)}?moi=1`);
      // Backend đã làm trống giỏ; tải lại chạy ngầm để phản hồi chậm không giữ chân trang chi tiết đơn.
      void reload();
      return;
    }

    setSubmitting(false);

    if (res.error.code === 'VALIDATION_ERROR') {
      const serverErrors = fieldErrors(res.error.details);
      setErrors(serverErrors);
      focusFirstError(formEl, serverErrors);
    } else {
      setAlert({
        text: res.error.message ?? 'Chưa đặt được hàng, vui lòng thử lại.',
        cart: CART_PROBLEMS.has(res.error.code),
      });
    }

    if (CART_PROBLEMS.has(res.error.code)) {
      void reload();
    }
  }

  // Render một lựa chọn phương thức thanh toán dạng thẻ radio.
  const radio = (value: Method, title: string, text: string) => (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-card border p-4 ${
        method === value ? 'border-brand-ink bg-mint' : 'border-line'
      }`}
    >
      <input
        type="radio"
        name="paymentMethod"
        value={value}
        checked={method === value}
        onChange={() => setMethod(value)}
        className="mt-1 size-5 accent-[var(--brand-teal-ink)]"
      />
      <span>
        <b className="block text-ink">{title}</b>
        <span className="text-sm">{text}</span>
      </span>
    </label>
  );

  return (
    <form
      id="checkout-form"
      onSubmit={onSubmit}
      onBlur={(e) => setCheckoutDraft(readAddress(e.currentTarget))}
      noValidate
      className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start"
    >
      <div className="flex flex-col gap-6">
        {problem && (
          <div ref={alertBox} tabIndex={-1} className="flex scroll-mt-20 flex-col gap-2">
            <FormAlert message={problem.text} />
            {problem.cart && (
              <Link
                href="/gio-hang"
                className="inline-flex min-h-11 items-center font-bold text-brand-ink underline"
              >
                Quay lại giỏ hàng để điều chỉnh
              </Link>
            )}
          </div>
        )}

        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-lg font-extrabold text-ink">Giao hàng tới</legend>
          <TextField
            name="fullName"
            defaultValue={checkoutDraft?.fullName}
            label="Họ tên người nhận"
            autoComplete="name"
            enterKeyHint="next"
            required
            error={errors['shippingAddress.fullName']}
          />
          <TextField
            name="phone"
            defaultValue={checkoutDraft?.phone}
            label="Số điện thoại"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            enterKeyHint="next"
            required
            error={errors['shippingAddress.phone']}
          />
          <TextField
            name="addressLine"
            defaultValue={checkoutDraft?.addressLine}
            label="Địa chỉ (số nhà, đường, phường / xã)"
            autoComplete="street-address"
            enterKeyHint="next"
            required
            error={errors['shippingAddress.addressLine']}
          />
          <TextField
            name="city"
            defaultValue={checkoutDraft?.city}
            label="Tỉnh / thành phố"
            autoComplete="address-level1"
            enterKeyHint="next"
            required
            error={errors['shippingAddress.city']}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="f-note" className="text-sm font-bold text-ink">
              Ghi chú (không bắt buộc)
            </label>
            <textarea
              id="f-note"
              name="note"
              defaultValue={checkoutDraft?.note}
              rows={3}
              maxLength={500}
              aria-describedby={errors.note ? 'f-note-error' : undefined}
              className="rounded-[var(--radius-sm)] border border-line bg-surface p-3 text-base text-ink"
            />
            {errors.note && (
              <p id="f-note-error" className="text-sm text-pink-ink">
                {errors.note}
              </p>
            )}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-lg font-extrabold text-ink">Thanh toán</legend>
          {radio('COD', 'Thanh toán khi nhận hàng (COD)', 'Trả tiền mặt cho người giao hàng.')}
          {bank &&
            radio(
              'BANK_TRANSFER',
              'Chuyển khoản ngân hàng',
              'Cửa hàng giữ hàng cho bạn 24 giờ; thông tin chuyển khoản hiện ngay sau khi đặt.',
            )}
        </fieldset>
      </div>

      <section
        aria-labelledby="checkout-summary"
        className="flex flex-col gap-3 rounded-panel bg-surface-alt p-5 tabular-nums"
      >
        <h2 id="checkout-summary" className="text-lg font-extrabold">
          Đơn hàng ({cartCount(cart)} sản phẩm)
        </h2>
        <ul className="flex flex-col text-sm">
          {cart.items.map((line) => (
            <li key={line.id} className="flex justify-between gap-3 border-b border-line py-2">
              <span className="min-w-0">
                {line.product.name} · {variantLabel(line.variant)} × {line.quantity}
                {lineIssue(line) && (
                  <span className="block text-pink-ink">{lineIssue(line)}</span>
                )}
              </span>
              <span className="shrink-0 font-bold text-ink">{formatVnd(line.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between font-extrabold text-ink">
          <span>Tạm tính</span>
          <span>{formatVnd(cart.subtotal)}</span>
        </p>
        <p className="text-sm text-muted">
          Phí giao hàng được báo khi cửa hàng xác nhận đơn.
        </p>
        <button
          type="submit"
          disabled={submitting || blocked}
          className="min-h-12 rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-deep disabled:opacity-60"
        >
          {submitting ? 'Đang đặt hàng…' : 'Đặt hàng'}
        </button>
      </section>

      {/* Nằm bên trong form (chỉ cố định ở cạnh dưới), nên submit y hệt nút tóm tắt: dùng chung validate và Idempotency-Key. */}
      <StickyActionBar label="Đặt hàng">
        <span className="text-sm">Tạm tính <b className="block text-base text-ink tabular-nums">{formatVnd(cart.subtotal)}</b></span>
        <button
          type="submit"
          form="checkout-form"
          disabled={submitting || blocked}
          className="min-h-12 rounded-full bg-brand-ink px-6 font-bold text-white disabled:opacity-60"
        >
          {submitting ? 'Đang đặt…' : 'Đặt hàng'}
        </button>
      </StickyActionBar>
    </form>
  );
}

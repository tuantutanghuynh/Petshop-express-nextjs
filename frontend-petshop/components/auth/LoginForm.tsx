'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Biểu mẫu đăng nhập tài khoản khách hàng và đồng bộ giỏ hàng sau khi đăng nhập thành công.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { bffFetch } from '../../lib/bffClient';
import { fieldErrors, focusFirstError, validateLogin, type FieldErrors } from '../../lib/forms';
import { useCart } from '../cart/CartProvider';
import { FormAlert } from '../ui/FormAlert';
import { TextField } from '../ui/TextField';

// Sai email hay sai mật khẩu đều nhận cùng một thông báo lỗi 401 từ backend,
// tránh để form bị lợi dụng dò xem email nào đã đăng ký tài khoản.
export function LoginForm({ next, notice }: { next: string; notice?: string }) {
  const router = useRouter();
  const { reload } = useCart();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Kiểm tra dữ liệu đầu vào, gửi yêu cầu đăng nhập và tải lại giỏ hàng trước khi chuyển trang.
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Lưu tham chiếu phần tử form trước khi await vì event.currentTarget sẽ trở thành null sau đó.
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const values = {
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
    };
    const clientErrors = validateLogin(values);

    setErrors(clientErrors);
    setAlert(null);
    if (Object.keys(clientErrors).length > 0) {
      focusFirstError(formEl, clientErrors);
      return;
    }

    setSubmitting(true);
    const res = await bffFetch('/api/auth/login', { method: 'POST', body: values });

    if (res.ok) {
      // Giỏ hàng dùng chung vẫn đang ở trạng thái chưa đăng nhập; nếu không reload trước thì
      // trang /dat-hang sẽ đẩy khách quay ngược lại màn hình đăng nhập.
      await reload();
      router.replace(next);
      router.refresh();
      return;
    }

    setSubmitting(false);
    if (res.error.code === 'VALIDATION_ERROR') {
      const serverErrors = fieldErrors(res.error.details);
      setErrors(serverErrors);
      focusFirstError(formEl, serverErrors);
    } else {
      setAlert(res.error.message ?? 'Đăng nhập không thành công, vui lòng thử lại.');
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {notice && (
        <p
          role="status"
          className="rounded-card bg-mint px-4 py-3 text-sm font-bold text-brand-deep"
        >
          {notice}
        </p>
      )}
      <FormAlert message={alert} />
      <TextField
        name="email"
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="email"
        enterKeyHint="next"
        required
        error={errors.email}
      />
      <div className="flex flex-col gap-1">
        <TextField
          name="password"
          label="Mật khẩu"
          type="password"
          autoComplete="current-password"
          enterKeyHint="go"
          required
          error={errors.password}
        />
        <Link
          href="/quen-mat-khau"
          className="inline-flex min-h-11 items-center self-end text-sm font-bold text-brand-ink underline"
        >
          Quên mật khẩu?
        </Link>
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="min-h-12 rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-deep disabled:opacity-60"
      >
        {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
      </button>
      <p className="text-center text-sm">
        Chưa có tài khoản?{' '}
        <Link
          href={`/dang-ky?next=${encodeURIComponent(next)}`}
          className="inline-flex min-h-11 items-center font-bold text-brand-ink underline"
        >
          Đăng ký
        </Link>
      </p>
    </form>
  );
}

'use client';

// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 2/5] Xem: docs/REBUILD_INDEX.md
// Biểu mẫu đăng ký tài khoản khách hàng mới và đồng bộ giỏ hàng ngay sau khi tạo tài khoản.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { bffFetch } from '../../lib/bffClient';
import {
  fieldErrors,
  focusFirstError,
  validateRegister,
  type FieldErrors,
} from '../../lib/forms';
import { useCart } from '../cart/CartProvider';
import { FormAlert } from '../ui/FormAlert';
import { TextField } from '../ui/TextField';

// Form tạo tài khoản khách hàng và điều hướng về đường dẫn `next` sau khi hoàn tất.
export function RegisterForm({ next }: { next: string }) {
  const router = useRouter();
  const { reload } = useCart();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Kiểm tra thông tin đăng ký, gọi API tạo tài khoản và xử lý các nhóm lỗi trả về.
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Lưu tham chiếu phần tử form trước khi await vì event.currentTarget sẽ trở thành null sau đó.
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const values = {
      fullName: String(form.get('fullName') ?? ''),
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
      confirmPassword: String(form.get('confirmPassword') ?? ''),
    };
    const clientErrors = validateRegister(values);

    setErrors(clientErrors);
    setAlert(null);
    if (Object.keys(clientErrors).length > 0) {
      focusFirstError(formEl, clientErrors);
      return;
    }

    setSubmitting(true);
    const res = await bffFetch('/api/auth/register', {
      method: 'POST',
      body: { ...values, fullName: values.fullName.trim() },
    });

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
    } else if (res.error.code === 'EMAIL_TAKEN') {
      setErrors({ email: res.error.message ?? 'Email này đã được đăng ký' });
    } else {
      setAlert(res.error.message ?? 'Đăng ký không thành công, vui lòng thử lại.');
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormAlert message={alert} />
      <TextField
        name="fullName"
        label="Họ tên"
        autoComplete="name"
        enterKeyHint="next"
        required
        error={errors.fullName}
      />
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
      <TextField
        name="password"
        label="Mật khẩu"
        type="password"
        autoComplete="new-password"
        enterKeyHint="next"
        required
        hint="Ít nhất 8 ký tự, có chữ hoa, chữ thường, chữ số và ký tự đặc biệt."
        error={errors.password}
      />
      <TextField
        name="confirmPassword"
        label="Nhập lại mật khẩu"
        type="password"
        autoComplete="new-password"
        enterKeyHint="go"
        required
        error={errors.confirmPassword}
      />
      <button
        type="submit"
        disabled={submitting}
        className="min-h-12 rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-deep disabled:opacity-60"
      >
        {submitting ? 'Đang tạo tài khoản…' : 'Tạo tài khoản'}
      </button>
      <p className="text-center text-sm">
        Đã có tài khoản?{' '}
        <Link
          href={`/dang-nhap?next=${encodeURIComponent(next)}`}
          className="inline-flex min-h-11 items-center font-bold text-brand-ink underline"
        >
          Đăng nhập
        </Link>
      </p>
    </form>
  );
}

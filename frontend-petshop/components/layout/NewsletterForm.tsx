'use client';

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Form đăng ký nhận bản tin ở chân trang (theo spec 2026-11-07).
// Chỉ tự điền email của khách đã đăng nhập khi focus lần đầu vào ô trống thay vì gọi API lúc tải trang,
// vì khối đăng ký xuất hiện ở mọi trang trong khi đa số khách truy cập chưa đăng nhập.

import { useRef, useState, type FormEvent } from 'react';
import { bffFetch } from '../../lib/bffClient';
import { fieldErrors, focusFirstError, type FieldErrors } from '../../lib/forms';
import { NEWSLETTER_CONSENT_TEXT, validateNewsletter } from '../../lib/newsletter';
import type { Customer } from '../../lib/types';

// Quản lý form đăng ký bản tin: tự điền email khi cần, kiểm tra hợp lệ và gửi yêu cầu qua BFF.
export function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const askedMe = useRef(false);

  // Hỏi /api/auth/me tối đa một lần khi khách focus vào ô email đang trống để tự điền sẵn email.
  async function prefill() {
    if (askedMe.current || email) {
      return;
    }
    askedMe.current = true;
    const me = await bffFetch<Customer>('/api/auth/me');
    if (me.ok) {
      setEmail((current) => current || me.data.email);
    }
  }

  // Kiểm tra dữ liệu nhập phía client rồi gửi đăng ký bản tin lên server.
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const clientErrors = validateNewsletter({ email });
    setErrors(clientErrors);
    setAlert(null);

    if (Object.keys(clientErrors).length > 0) {
      return focusFirstError(formEl, clientErrors);
    }

    setSubmitting(true);
    const res = await bffFetch<{ message: string }>('/api/newsletter/subscribe', {
      method: 'POST',
      body: { email: email.trim() },
    });
    setSubmitting(false);

    if (res.ok) {
      return setDone(res.data.message);
    }

    // Phân biệt lỗi dữ liệu đầu vào theo từng trường với lỗi hệ thống chung.
    if (res.error.code === 'VALIDATION_ERROR') {
      const serverErrors = fieldErrors(res.error.details);
      setErrors(serverErrors);
      focusFirstError(formEl, serverErrors);
    } else {
      setAlert(res.error.message ?? 'Chưa đăng ký được, vui lòng thử lại.');
    }
  }

  if (done) {
    return (
      <p role="status" className="rounded-card bg-white/15 px-4 py-3 font-bold text-white">
        {done} Không thấy thư? Kiểm tra cả mục Thư rác / Quảng cáo.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 md:flex-row">
        <label htmlFor="f-newsletter-email" className="sr-only">
          Email nhận tin
        </label>
        <input
          id="f-newsletter-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          enterKeyHint="send"
          placeholder="Email của bạn"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onFocus={() => void prefill()}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={
            errors.email ? 'f-newsletter-email-error newsletter-consent' : 'newsletter-consent'
          }
          className="min-h-12 w-full min-w-0 rounded-full border-0 bg-white px-5 text-base text-ink md:w-72"
        />
        <button
          type="submit"
          disabled={submitting}
          className="min-h-12 w-full shrink-0 whitespace-nowrap rounded-full bg-yellow px-6 font-bold text-ink hover:brightness-95 active:brightness-90 disabled:opacity-60 md:w-auto"
        >
          {submitting ? 'Đang gửi…' : 'Đăng ký'}
        </button>
      </div>

      {errors.email && (
        <p id="f-newsletter-email-error" className="text-sm font-bold text-yellow">
          {errors.email}
        </p>
      )}
      {alert && (
        <p role="alert" className="text-sm font-bold text-yellow">
          {alert}
        </p>
      )}
      <p id="newsletter-consent" className="text-sm text-white/85">
        {NEWSLETTER_CONSENT_TEXT}
      </p>
    </form>
  );
}

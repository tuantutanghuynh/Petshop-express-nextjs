'use client';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { adminLogout, clearLegacyTokens } from '../../../lib/adminAuth';
import { bffFetch } from '../../../lib/bffClient';

type LoginData = { user?: { role?: string } };

// Signs in through the BFF (ADR-029): the tokens land in httpOnly cookies, shared with the
// storefront session. A customer account that signs in here is signed out again at once — the
// backend would refuse every admin call anyway, but they should hear why instead of seeing an
// empty admin shell.
export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await bffFetch<LoginData>('/api/auth/login', { method: 'POST', body: { email, password } });
    if (!res.ok) {
      setSubmitting(false);
      setError(res.status === 401 ? 'Email hoặc mật khẩu sai' : res.error.message ?? 'Chưa đăng nhập được, vui lòng thử lại.');
      return;
    }
    if (res.data?.user?.role !== 'admin') {
      await adminLogout();
      setSubmitting(false);
      setError('Tài khoản này không có quyền quản trị.');
      return;
    }
    clearLegacyTokens();
    router.push('/admin');
  }

  return (
    <div className="mx-auto mt-8 w-full max-w-sm px-4">
      <h1 className="mb-4 text-2xl font-bold">Đăng nhập Admin</h1>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label htmlFor="admin-email" className="text-sm font-bold">Email</label>
        <input
          id="admin-email" type="email" required autoComplete="username" inputMode="email" value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="min-h-11 rounded border border-gray-300 px-3 py-2 text-base"
        />
        <label htmlFor="admin-password" className="text-sm font-bold">Mật khẩu</label>
        <input
          id="admin-password" type="password" required autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby={error ? 'admin-login-error' : undefined}
          className="min-h-11 rounded border border-gray-300 px-3 py-2 text-base"
        />
        <button type="submit" disabled={submitting} className="min-h-11 rounded bg-black px-3 py-2 text-white disabled:opacity-60">
          {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
      {error && <p id="admin-login-error" role="alert" className="mt-2 text-red-600">{error}</p>}
    </div>
  );
}

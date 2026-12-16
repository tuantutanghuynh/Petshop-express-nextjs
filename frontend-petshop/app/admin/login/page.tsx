'use client';

// [Giai đoạn 12A — Frontend Admin: Khung Admin, Auth, Upload & Trình soạn thảo Tiptap | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Trang đăng nhập dành cho quản trị viên (admin).

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { adminLogout, clearLegacyTokens } from '../../../lib/adminAuth';
import { bffFetch } from '../../../lib/bffClient';

type LoginData = {
  user?: {
    role?: string;
  };
};

// Đăng nhập qua BFF (ADR-029): token được lưu trong httpOnly cookie và dùng chung với phiên
// của trang bán hàng. Nếu tài khoản khách hàng đăng nhập ở đây thì hệ thống sẽ đăng xuất ngay
// lập tức — backend vốn cũng chặn mọi lệnh admin, nhưng làm vậy để báo rõ lý do thay vì hiện
// một giao diện admin trống.
export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Xử lý gửi biểu mẫu đăng nhập và kiểm tra quyền quản trị của tài khoản.
  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    // Gửi thông tin đăng nhập qua BFF
    const res = await bffFetch<LoginData>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });

    if (!res.ok) {
      setSubmitting(false);
      setError(
        res.status === 401
          ? 'Email hoặc mật khẩu sai'
          : res.error.message ?? 'Chưa đăng nhập được, vui lòng thử lại.',
      );
      return;
    }

    // Từ chối và đăng xuất ngay nếu tài khoản không có vai trò admin
    if (res.data?.user?.role !== 'admin') {
      await adminLogout();
      setSubmitting(false);
      setError('Tài khoản này không có quyền quản trị.');
      return;
    }

    // Dọn token cũ (nếu còn lưu từ cơ chế trước đây) rồi chuyển vào trang quản trị
    clearLegacyTokens();
    router.push('/admin');
  }

  return (
    <div className="mx-auto mt-8 w-full max-w-sm px-4">
      <h1 className="mb-4 text-2xl font-bold">Đăng nhập Admin</h1>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label htmlFor="admin-email" className="text-sm font-bold">
          Email
        </label>
        <input
          id="admin-email"
          type="email"
          required
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="min-h-11 rounded border border-gray-300 px-3 py-2 text-base"
        />
        <label htmlFor="admin-password" className="text-sm font-bold">
          Mật khẩu
        </label>
        <input
          id="admin-password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby={error ? 'admin-login-error' : undefined}
          className="min-h-11 rounded border border-gray-300 px-3 py-2 text-base"
        />
        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 rounded bg-black px-3 py-2 text-white disabled:opacity-60"
        >
          {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
      {error && (
        <p id="admin-login-error" role="alert" className="mt-2 text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

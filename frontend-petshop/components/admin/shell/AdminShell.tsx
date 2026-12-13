'use client';

import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ADMIN_LOGIN_PATH, adminLogout, authFetch } from '../../../lib/adminAuth';
import { ADMIN_BADGES_CHANGED, activeNavItem } from '../../../lib/adminNav';
import { BRAND_LOGO, LOGO_HORIZONTAL_WHITE_SIZE } from '../../../lib/brand';
import { SITE_NAME, SITE_TAGLINE } from '../../../lib/site';
import { AdminNavList } from './AdminNavList';

// Shared admin chrome (wireframe layout.js / wf.css .admin*): a dark 240px sidebar from 1024px, a ☰
// drawer below it, a sticky top bar with the page title, the signed-in email and "Đăng xuất". It is
// also the auth gate for the pages: nothing inside renders until /auth/me confirms an admin
// session. The session lives in httpOnly cookies (ADR-029), so the page cannot look at it — it
// asks. A visitor with no session cookie at all never gets here: proxy.ts redirects them first.
// /admin/login itself is rendered bare.
type Session = 'checking' | 'admin' | 'unavailable';

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const isLogin = pathname === ADMIN_LOGIN_PATH;

  useEffect(() => {
    if (isLogin) return;
    let active = true;
    authFetch<{ email: string; role: string }>('/auth/me')
      .then(async (res) => {
        if (!active) return;
        if (res.data?.role === 'admin') {
          setEmail(res.data.email);
          setSession('admin');
        } else if (res.data) {
          // Signed in, but as a customer: end that session here and show the admin login.
          await adminLogout();
          router.replace(ADMIN_LOGIN_PATH);
        } else {
          setSession('unavailable'); // backend down or asleep; signing out would not help
        }
      })
      .catch(() => undefined); // no session left: authFetch has already sent the page to the login
    return () => {
      active = false;
    };
  }, [isLogin, router]);

  useEffect(() => {
    drawer.current?.close();
  }, [pathname]);

  // Reviews waiting for moderation (ADR-027), shown next to "Đánh giá"; re-read on every page change
  // so it drops right after the admin works through the queue. A failure just shows no badge.
  const [badges, setBadges] = useState<Record<string, number>>({});
  useEffect(() => {
    if (isLogin || session !== 'admin') return;
    let active = true;
    const read = () => {
      authFetch<{ pending: number }>('/reviews/admin/pending-count').then((res) => {
        if (active && res.data) setBadges({ '/admin/danh-gia': res.data.pending });
      }).catch(() => undefined);
    };
    read();
    window.addEventListener(ADMIN_BADGES_CHANGED, read);
    return () => {
      active = false;
      window.removeEventListener(ADMIN_BADGES_CHANGED, read);
    };
  }, [isLogin, session, pathname]);

  if (isLogin) return <>{children}</>;

  async function logout() {
    await adminLogout(); // the cookies go even when the backend cannot be reached
    router.replace(ADMIN_LOGIN_PATH);
  }

  const title = activeNavItem(pathname)?.label ?? 'Quản trị';
  const brand = (
    // The one-colour white logo: the guide's version for dark backgrounds.
    <div className="mb-4 flex flex-col gap-1 px-3 text-white">
      <Image src={BRAND_LOGO.horizontalWhite} alt={`${SITE_NAME} – ${SITE_TAGLINE}`} width={LOGO_HORIZONTAL_WHITE_SIZE.width}
        height={LOGO_HORIZONTAL_WHITE_SIZE.height} unoptimized className="h-8 w-auto max-w-full self-start" />
      <span className="text-xs font-bold tracking-wide text-white/70 uppercase">Quản trị</span>
    </div>
  );

  // Nothing of the admin area is named before the session is confirmed.
  const menu = session === 'admin' && <nav aria-label="Quản trị"><AdminNavList pathname={pathname} badges={badges} /></nav>;

  return (
    <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] bg-surface-alt lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh overflow-y-auto bg-ink px-3 py-4 lg:block">
        {brand}
        {menu}
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-line bg-surface px-4">
          {menu && (
            <button type="button" aria-label="Mở menu quản trị" onClick={() => drawer.current?.showModal()}
              className="grid size-11 shrink-0 place-items-center rounded-full text-xl hover:bg-mint lg:hidden">☰</button>
          )}
          <strong className="min-w-0 truncate text-ink">{title}</strong>
          <span className="ml-auto hidden max-w-[16rem] truncate text-sm text-muted sm:inline">{email ?? ''}</span>
          <button type="button" onClick={logout} className="ml-auto min-h-11 shrink-0 rounded-full sm:ml-0 border border-line px-4 text-sm font-bold text-ink hover:bg-mint">Đăng xuất</button>
        </header>
        <main id="main" className="p-4 md:p-6">
          {session === 'admin' && children}
          {session === 'checking' && <p className="text-muted" role="status">Đang kiểm tra đăng nhập…</p>}
          {session === 'unavailable' && (
            <p className="text-pink-ink" role="alert">Chưa kết nối được máy chủ. Vui lòng tải lại trang sau ít phút.</p>
          )}
        </main>
      </div>
      <dialog ref={drawer} aria-label="Menu quản trị" onClick={(e) => { if (e.target === e.currentTarget) drawer.current?.close(); }}
        className="m-0 h-dvh max-h-none w-[min(85vw,280px)] max-w-none bg-ink p-0 backdrop:bg-ink/60 lg:hidden">
        <div className="flex h-full flex-col overflow-y-auto px-3 py-4">
          <div className="flex items-start justify-between">
            {brand}
            <button type="button" aria-label="Đóng menu" onClick={() => drawer.current?.close()} className="grid size-11 place-items-center rounded-full text-xl text-white">✕</button>
          </div>
          {menu}
        </div>
      </dialog>
    </div>
  );
}

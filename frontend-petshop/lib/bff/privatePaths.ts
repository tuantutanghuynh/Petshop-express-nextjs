import { cookieNames } from './cookies';

// Pages that only make sense for a signed-in customer. They are static shells that load their data
// in the browser, so without a check before rendering a visitor would see a skeleton, then a
// "Đăng nhập" button to click. Whole-segment match: /tai-khoan-x is not part of the account area.
const PRIVATE_PREFIXES = ['/tai-khoan', '/dat-hang'];

// The admin area shares the same session cookies (ADR-029) but has its own login page, which
// must itself stay reachable without a session.
const ADMIN_PREFIX = '/admin';
const ADMIN_LOGIN = '/admin/login';

const underPrefix = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

function isAdminArea(pathname: string): boolean {
  return underPrefix(pathname, ADMIN_PREFIX) && !underPrefix(pathname, ADMIN_LOGIN);
}

export function needsSignIn(pathname: string): boolean {
  return isAdminArea(pathname) || PRIVATE_PREFIXES.some((p) => underPrefix(pathname, p));
}

export function loginRedirectPath(pathname: string, search = ''): string {
  if (isAdminArea(pathname)) return ADMIN_LOGIN;
  return `/dang-nhap?next=${encodeURIComponent(pathname + search)}`;
}

// Optimistic check only: a cookie can outlive a revoked session. The backend still decides access,
// and a page that ends up signed out falls back to SignInRedirect (or, in the admin, AdminShell).
export function hasSessionCookie(get: (name: string) => unknown): boolean {
  const { access, refresh } = cookieNames();
  return Boolean(get(access) || get(refresh));
}

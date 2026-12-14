import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountView } from '../components/account/AccountView';
import { AdminShell } from '../components/admin/shell/AdminShell';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { authFetch } from '../lib/adminAuth';
import { BACKEND_TIMEOUT_MS, apiFetch } from '../lib/apiClient';
import { login, type CookieJar } from '../lib/bff/session';
import { securedCookieOptions } from '../lib/bff/cookies';
import { securityHeaders } from '../lib/securityHeaders';
import { cleanup, render, settle } from './helpers/render';

// Audit wave 5 (2026-12-13): waiting limits, error screens, paging, admin shell, headers, cookies.

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/san-pham', useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock('../components/cart/CartProvider', () => ({ useCart: () => ({ logout: async () => undefined }) }));

const json = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (data: unknown, meta: unknown = null) => json(200, { data, meta, error: null });

beforeEach(() => {
  HTMLDialogElement.prototype.close ??= () => undefined;
});
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a backend that never answers', () => {
  it('gives it longer than Render needs to wake up', () => expect(BACKEND_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000));

  it('makes a page read fail instead of waiting for ever', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const outcome = apiFetch('/blog').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(BACKEND_TIMEOUT_MS + 1);
    expect(await outcome).toMatchObject({ status: 504, code: 'BACKEND_TIMEOUT' });
  });

  it('puts the same limit on calls relayed for a visitor', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('timed out', 'TimeoutError');
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const jar: CookieJar = { get: () => undefined, set: () => undefined };
    expect((await login(jar, {}, {})).body.error?.code).toBe('BACKEND_UNAVAILABLE');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('authFetch answers', () => {
  it('treats an empty 204 as success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(204, null)));
    expect(await authFetch('/gallery/1', { method: 'DELETE' })).toEqual({ data: null, meta: null, error: null });
  });

  it('never reports success for a failed call, whatever its body looks like', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(429, { status: 'error', message: 'slow down' })));
    expect((await authFetch('/gallery/1')).error?.code).toBe('BAD_RESPONSE');
  });
});

describe('my orders', () => {
  const orders = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, code: `NP-${i}`, createdAt: '2026-12-01T00:00:00Z', items: [], grandTotal: 1000, orderStatus: 'CONFIRMED', paymentStatus: 'UNPAID' }));
  const show = async (total: number) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/auth/me') ? ok({ id: 'u', email: 'a@b.vn' }) : ok(orders(10), { page: 1, pageSize: 10, total }))));
    const el = await render(createElement(AccountView));
    await settle();
    return el.textContent ?? '';
  };

  it('offers older orders only when there are some', async () => {
    expect(await show(10)).not.toContain('Cũ hơn');
    expect(await show(11)).toContain('Cũ hơn');
  });
});

describe('the admin menu', () => {
  it('appears only once the session is confirmed', async () => {
    let answer: (r: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.includes('/auth/me') ? new Promise<Response>((r) => { answer = r; }) : Promise.resolve(ok({ pending: 0 })))));
    const el = await render(createElement(AdminShell, null, 'Nội dung'));
    expect(el.textContent).not.toContain('Đơn hàng');
    expect(el.querySelector('[aria-label="Mở menu quản trị"]')).toBeNull();
    answer(ok({ email: 'admin@shop.vn', role: 'admin' }));
    await settle();
    expect(el.textContent).toContain('Đơn hàng');
    expect(el.querySelector('[aria-label="Mở menu quản trị"]')).not.toBeNull();
  });
});

describe('the error screen', () => {
  it('speaks Vietnamese, offers a retry and shows the code for the log', async () => {
    const retry = vi.fn();
    const el = await render(createElement(ErrorNotice, { digest: '123456', retry, homeHref: '/' }));
    expect(el.textContent).toContain('Trang này đang gặp sự cố');
    expect(el.textContent).toContain('123456');
    el.querySelector('button')?.click();
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe('security headers', () => {
  const value = (dev: boolean, key: string) => securityHeaders(dev).find((h) => h.key === key)?.value ?? '';

  it('forbids framing, type guessing and leaking full addresses', () => {
    expect(value(false, 'X-Frame-Options')).toBe('DENY');
    expect(value(false, 'X-Content-Type-Options')).toBe('nosniff');
    expect(value(false, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('only watches with the content policy for now, and allows the shop photos', () => {
    expect(value(false, 'Content-Security-Policy')).toBe('');
    const csp = value(false, 'Content-Security-Policy-Report-Only');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'"); // the same rule as X-Frame-Options
    expect(csp).toMatch(/img-src [^;]*https:\/\/res\.cloudinary\.com/);
    expect(csp).toContain("connect-src 'self' http://api.test;"); // some admin screens read the API directly
    expect(csp).not.toContain('unsafe-eval');
    expect(value(true, 'Content-Security-Policy-Report-Only')).toContain('unsafe-eval'); // next dev needs it
  });
});

describe('session cookies over HTTPS', () => {
  const plain = { httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge: 60 } as const;
  it('are Secure on any HTTPS address, previews included', () => {
    expect(securedCookieOptions(plain, 'https').secure).toBe(true);
    expect(securedCookieOptions(plain, 'https,http').secure).toBe(true);
  });
  it('still work on plain http://localhost', () => {
    expect(securedCookieOptions(plain, 'http').secure).toBe(false);
    expect(securedCookieOptions(plain, null).secure).toBe(false);
    expect(securedCookieOptions({ ...plain, secure: true }, null).secure).toBe(true);
  });
});

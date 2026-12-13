import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminLogout, authFetch, clearLegacyTokens } from '../lib/adminAuth';

// The admin pages call the Next relay (/api/admin/*) with the httpOnly session cookie (ADR-029):
// no token is ever read or stored in the browser, and an expired access cookie is refreshed through
// the one shared queue in lib/bffClient.ts.

type Call = { url: string; init: RequestInit };

const envelope = (data: unknown, error: { code: string } | null = null, meta: unknown = null) => ({ data, meta, error });
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Fake Next server: the access cookie is "expired" until /api/auth/refresh has run once.
function installServer(options: { refreshOk?: boolean; noSession?: boolean } = {}) {
  const calls: Call[] = [];
  let fresh = false;
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === '/api/auth/refresh') {
      await new Promise((r) => setTimeout(r, 10));
      if (options.refreshOk === false) return jsonResponse(401, envelope(null, { code: 'UNAUTHENTICATED' }));
      fresh = true;
      return jsonResponse(200, envelope({ refreshed: true }));
    }
    if (url === '/api/auth/logout') return jsonResponse(200, envelope({ loggedOut: true }));
    if (options.noSession) return jsonResponse(401, envelope(null, { code: 'UNAUTHENTICATED' }));
    if (!fresh) return jsonResponse(401, envelope(null, { code: 'ACCESS_EXPIRED' }));
    return jsonResponse(200, envelope('secret', null, { page: 1, total: 3 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

const headersOf = (call: Call) => new Headers(call.init.headers);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('authFetch', () => {
  it('calls the Next relay with the session cookie, a JSON body type and no bearer token', async () => {
    const { calls, fetchMock } = installServer();
    fetchMock.mockImplementationOnce(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return jsonResponse(200, envelope(1));
    });
    await authFetch('/blog/admin/list', { method: 'POST', body: JSON.stringify({ a: 1 }), headers: { Authorization: 'Bearer stale' } });

    expect(calls[0].url).toBe('/api/admin/blog/admin/list');
    expect(calls[0].init.credentials).toBe('same-origin');
    expect(headersOf(calls[0]).get('Content-Type')).toBe('application/json');
    expect(headersOf(calls[0]).get('Authorization')).toBeNull();
  });

  it('does not force a JSON content type on FormData uploads', async () => {
    const { calls } = installServer();
    const form = new FormData();
    form.append('image', new Blob(['x']), 'a.png');
    await authFetch('/uploads/image', { method: 'POST', body: form });
    expect(headersOf(calls[0]).get('Content-Type')).toBeNull();
  });

  it('returns the whole envelope, meta included, and backend errors as they are', async () => {
    const { fetchMock } = installServer();
    fetchMock.mockImplementationOnce(async () => jsonResponse(200, envelope(['a'], null, { page: 2, total: 9 })));
    expect(await authFetch('/products/admin')).toEqual({ data: ['a'], meta: { page: 2, total: 9 }, error: null });

    fetchMock.mockImplementationOnce(async () => jsonResponse(422, envelope(null, { code: 'VALIDATION_ERROR' })));
    expect((await authFetch('/products/admin', { method: 'POST', body: '{}' })).error).toEqual({ code: 'VALIDATION_ERROR' });
  });

  it('refreshes once and retries when the access cookie has expired', async () => {
    const { calls } = installServer();
    const json = await authFetch('/blog/admin/list');

    expect(json.data).toBe('secret');
    expect(calls.map((c) => c.url)).toEqual(['/api/admin/blog/admin/list', '/api/auth/refresh', '/api/admin/blog/admin/list']);
  });

  it('shares ONE refresh between concurrent expired calls', async () => {
    const { calls } = installServer();
    const results = await Promise.all(Array.from({ length: 5 }, () => authFetch('/blog/admin/list')));

    expect(results.every((r) => r.data === 'secret')).toBe(true);
    expect(calls.filter((c) => c.url === '/api/auth/refresh')).toHaveLength(1);
  });

  it('sends the admin to the login page when the refresh fails', async () => {
    installServer({ refreshOk: false });
    const location = { href: '/admin/posts' };
    vi.stubGlobal('location', location);

    await expect(authFetch('/blog/admin/list')).rejects.toThrow('Session expired');
    expect(location.href).toBe('/admin/login');
  });

  it('does not try to refresh when there is no session at all', async () => {
    const { calls } = installServer({ noSession: true });
    vi.stubGlobal('location', { href: '/admin' });

    await expect(authFetch('/orders/admin')).rejects.toThrow('Session expired');
    expect(calls.some((c) => c.url === '/api/auth/refresh')).toBe(false);
  });

  it('answers with an error envelope instead of throwing when the connection is lost', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const res = await authFetch('/auth/me');
    expect(res.data).toBeNull();
    expect(res.error?.code).toBe('NETWORK_ERROR');
    expect(res.error?.message).toBeTruthy();
  });

  it('answers with an error envelope when the server sends a page instead of JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));
    expect((await authFetch('/products/admin')).error?.code).toBe('BAD_RESPONSE');
  });
});

describe('legacy tokens', () => {
  it('removes the tokens the old localStorage login left behind', () => {
    localStorage.setItem('miniecom_access_token', 'a');
    localStorage.setItem('miniecom_refresh_token', 'r');
    localStorage.setItem('unrelated', 'keep');
    clearLegacyTokens();
    expect(localStorage.getItem('miniecom_access_token')).toBeNull();
    expect(localStorage.getItem('miniecom_refresh_token')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('keep');
  });

  it('adminLogout ends the BFF session and clears leftovers', async () => {
    const { calls } = installServer();
    localStorage.setItem('miniecom_access_token', 'a');
    await adminLogout();
    expect(calls.map((c) => [c.url, c.init.method])).toEqual([['/api/auth/logout', 'POST']]);
    expect(localStorage.getItem('miniecom_access_token')).toBeNull();
  });
});

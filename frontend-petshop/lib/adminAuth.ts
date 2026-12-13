'use client';

import { BAD_RESPONSE, NETWORK_ERROR, bffFetch, sharedRefresh } from './bffClient';
import type { ApiEnvelope } from './types';

// Browser side of the admin session (ADR-029). The admin used to keep its tokens in localStorage
// and call Express directly, so any script injected into the site could read the most powerful
// token there is. It now shares the customer's BFF session: the tokens live in httpOnly cookies
// and every admin call goes through /api/admin/* (app/api/admin/[...path]/route.ts).
//
// authFetch keeps its old signature on purpose — about thirty admin components call it with a
// backend path such as '/products/admin' and read the whole { data, meta, error } envelope back
// (meta carries the pagination), so only this file had to change.

// Keys the old localStorage login wrote. Removed on sign-in and sign-out so a token issued before
// the switch does not linger on the device.
const LEGACY_KEYS = ['miniecom_access_token', 'miniecom_refresh_token'];

export function clearLegacyTokens(): void {
  if (typeof window === 'undefined') return;
  for (const key of LEGACY_KEYS) localStorage.removeItem(key);
}

export const ADMIN_LOGIN_PATH = '/admin/login';

function send(path: string, options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.delete('Authorization'); // the relay adds the token from the cookie
  const isForm = options.body instanceof FormData;
  if (options.body != null && !isForm && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`/api/admin${path}`, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
}

async function errorCode(res: Response): Promise<string | undefined> {
  const body = (await res.clone().json().catch(() => null)) as { error?: { code?: unknown } } | null;
  return typeof body?.error?.code === 'string' ? body.error.code : undefined;
}

function failure<T>(error: { code: string; message: string }): ApiEnvelope<T> {
  return { data: null as T, meta: null, error: { ...error, details: null } };
}

// The access cookie has run out: refresh once through the shared queue and retry the call. Any
// other 401 means there is no session left, so the admin goes back to the login page. Every other
// outcome is an envelope, a lost connection or a gateway's HTML error page included: the screens
// already show `error.message`, while a rejected promise used to leave them loading forever.
export async function authFetch<T>(path: string, options: RequestInit = {}): Promise<ApiEnvelope<T>> {
  let res: Response;
  try {
    res = await send(path, options);
    if (res.status === 401 && (await errorCode(res)) === 'ACCESS_EXPIRED' && (await sharedRefresh())) {
      res = await send(path, options);
    }
  } catch {
    return failure(NETWORK_ERROR);
  }
  if (res.status === 401) {
    window.location.href = ADMIN_LOGIN_PATH;
    throw new Error('Session expired');
  }
  if (res.status === 204) return { data: null as T, meta: null, error: null };
  try {
    const body = (await res.json()) as ApiEnvelope<T>;
    // The screens decide by `error`, so a failed call must always carry one.
    return res.ok || body.error ? body : failure(BAD_RESPONSE);
  } catch {
    return failure(BAD_RESPONSE);
  }
}

// Ends the session on this device even when the backend cannot be reached (bffFetch never throws).
export async function adminLogout(): Promise<void> {
  await bffFetch('/api/auth/logout', { method: 'POST' });
  clearLegacyTokens();
}

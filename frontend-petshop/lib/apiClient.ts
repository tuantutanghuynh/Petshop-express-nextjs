import type { ApiEnvelope } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL;

// Error thrown for any non-2xx response, carrying the HTTP status and the backend's error code.
export class ApiRequestError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Longest wait for the backend. Render puts a free service to sleep and needs 30–60 s to wake it, so
// anything shorter would fail the first visit; without a limit a stuck backend kept pages waiting
// until the platform cut them.
export const BACKEND_TIMEOUT_MS = 75_000;

// A timer next to the request rather than an AbortSignal in it: React shares one fetch between
// generateMetadata and the page only when no signal is passed.
async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiRequestError('Máy chủ không trả lời', 504, 'BACKEND_TIMEOUT')), BACKEND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

// On the Next.js server, identifies the request as ours so the backend skips its rate limiter:
// every page is rendered from the server's single IP, and limiting that IP would block the whole
// storefront after a few dozen visitors (backend/middlewares/rateLimitKeys.ts). INTERNAL_API_SECRET
// has no NEXT_PUBLIC_ prefix, so Next never bundles it for the browser; the `window` check is a
// second guard because apiFetch also runs client-side (admin login), where the header must not go.
function withServerSecret(options: RequestInit): RequestInit {
  const secret = process.env.INTERNAL_API_SECRET;
  if (typeof window !== 'undefined' || !secret) return options;
  const headers = new Headers(options.headers);
  headers.set('X-Internal-Secret', secret);
  return { ...options, headers };
}

// Gọi API backend bằng fetch gốc (không dùng axios) để tận dụng cơ chế cache/revalidate
// tích hợp sẵn của Next.js (`next: { revalidate, tags }`) — axios không tham gia được
// cơ chế này vì nó không chạy qua hàm fetch mà Next.js đã "độ" lại.
export function apiFetch<T, M = null>(path: string, options: RequestInit = {}): Promise<ApiEnvelope<T, M>> {
  return withTimeout(request<T, M>(path, options));
}

async function request<T, M>(path: string, options: RequestInit): Promise<ApiEnvelope<T, M>> {
  const res = await fetch(`${API_URL}${path}`, withServerSecret(options));
  const json = await res.json();

  if (!res.ok) {
    throw new ApiRequestError(json.error?.message || 'Yêu cầu thất bại', res.status, json.error?.code);
  }

  return json; // { data, meta, error: null }
}

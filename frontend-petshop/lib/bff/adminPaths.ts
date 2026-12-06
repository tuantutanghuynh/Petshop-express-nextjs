// Which backend paths the admin relay (app/api/admin/[...path]/route.ts) may forward to. The admin
// pages used to call Express straight from the browser with a bearer token kept in localStorage;
// they now go through Next so the token stays in the httpOnly session cookie (ADR-029).
//
// The relay only ever adds the caller's own access token, so it cannot grant anything the backend
// would refuse — the backend still checks the role on every admin route. The allowlist keeps it
// from becoming a general proxy: auth endpoints that touch the refresh token (login, refresh,
// logout) have their own BFF routes and must never be reached through here, and a path that
// tries to climb out of /api/v1 with ".." is refused before any request is made.

const ADMIN_PREFIXES = [
  'products',
  'orders',
  'categories',
  'blog',
  'gallery',
  'uploads',
  'settings',
  'quote-requests',
  'contact',
  'newsletter',
  'reviews',
] as const;

// Only "who am I" from the auth area: the admin shell reads the email and role from it.
const ADMIN_EXACT = ['auth/me'] as const;

// A segment is one URL piece between slashes. Letters, digits and the URL-safe marks only: no
// "%2F" smuggled in, no empty piece from "//", and "." / ".." are refused below.
const SEGMENT = /^[A-Za-z0-9_.~-]+$/;

// Cap for one uploaded file. Vercel functions refuse request bodies above about 4.5MB, so a file
// relayed through Next has to stay under it; the admin pages shrink photos in the browser first
// (lib/imageShrink.ts) and this is the backstop for anything that is still too big.
export const ADMIN_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

// Turns the catch-all segments into the backend path ("/products/admin"), or null when the path
// is not one the relay forwards.
export function adminBackendPath(segments: readonly string[]): string | null {
  if (segments.length === 0) return null;
  if (!segments.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) return null;
  const joined = segments.join('/');
  const allowed =
    (ADMIN_EXACT as readonly string[]).includes(joined) || (ADMIN_PREFIXES as readonly string[]).includes(segments[0]);
  return allowed ? `/${joined}` : null;
}

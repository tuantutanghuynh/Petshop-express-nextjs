// Response headers for every page (next.config.ts). HSTS is not here: Vercel sends it itself.

// What pages may load. Report-Only: the browser names a violation in its console and blocks nothing.
// Enforce it (drop "-Report-Only") once the live site has run for a while without reports.
// 'unsafe-inline' is needed by the inline scripts Next puts in prerendered pages, which have no
// per-request nonce; next dev also evaluates code.
function contentPolicy(dev: boolean): string {
  // Some admin screens read public lists (categories, settings) from the API without the relay.
  const api = URL.canParse(process.env.NEXT_PUBLIC_API_URL ?? '') ? ` ${new URL(process.env.NEXT_PUBLIC_API_URL!).origin}` : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // data: and blob: are previews of a photo chosen but not uploaded yet.
    `img-src 'self' data: blob: https://res.cloudinary.com${dev ? ' http://localhost:4000' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${api}${dev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'", // what X-Frame-Options says below, for browsers that read only this
  ].join('; ');
}

export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    { key: 'X-Frame-Options', value: 'DENY' }, // no other site may show ours in a frame (clickjacking)
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, // a reset link never leaks its token
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Content-Security-Policy-Report-Only', value: contentPolicy(dev) },
  ];
}

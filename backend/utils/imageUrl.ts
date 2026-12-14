// Where a picture chosen in the admin may live: any https address (uploads return a Cloudinary one),
// or a file uploaded to this server before the move to Cloudinary. Everything else is refused:
// javascript: and data: are code or payloads, http: is blocked on an https page, and "//host" hides
// another site behind what looks like a local path.
export function isImageUrl(value: unknown): boolean {
  if (typeof value !== 'string' || /[\s\\]/.test(value.trim())) return false;
  const url = value.trim();
  if (/^\/uploads\/[^/]/.test(url)) return !url.includes('..');
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export default isImageUrl;

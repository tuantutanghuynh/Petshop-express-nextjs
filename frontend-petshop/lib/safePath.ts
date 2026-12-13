// A link that stays on this site: a path such as "/blog?page=2". Looking at the first characters is
// not enough — browsers drop tabs and newlines inside a URL, read "\" as "/" and resolve "/./", so
// "/<tab>/example.com" and "/\example.com" both open example.com. Used for ?next= after a login and
// for every link an admin types.
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
const BASE = 'http://this-site.invalid';

export function isSameSitePath(href: string): boolean {
  if (!href.startsWith('/') || CONTROL_OR_BACKSLASH.test(href)) return false;
  try {
    const url = new URL(href, BASE);
    return url.origin === BASE && !url.pathname.startsWith('//');
  } catch {
    return false;
  }
}

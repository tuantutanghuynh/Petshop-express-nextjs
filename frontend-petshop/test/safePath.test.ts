import { describe, expect, it } from 'vitest';
import { safeNext } from '../lib/forms';
import { safeLinkHref } from '../lib/richText';
import { isSafeHref } from '../lib/storefront';

// Browsers drop tabs and newlines inside a URL and read "\" as "/", so each of these starts with
// one slash yet opens example.com.
const LEAVES_THE_SITE = ['/\t/example.com', '/\n/example.com', '/\r/example.com', '\t//example.com', '/\\example.com', '/\t\\example.com', '/.//example.com', '/a/..//example.com'];
const STAYS = ['/', '/blog', '/danh-muc/meo?sort=-price#top', '/tim-kiem?q=pate%20mèo', '/a?next=//b'];

describe('links that only look like a path on this site', () => {
  it.each(LEAVES_THE_SITE)('refuses %j', (href) => {
    expect(safeNext(href)).toBe('/');
    expect(isSafeHref(href)).toBe(false);
    expect(safeLinkHref(href)).toBeNull();
  });
  it.each(STAYS)('keeps %j', (href) => {
    expect(safeNext(href)).toBe(href);
    expect(isSafeHref(href)).toBe(true);
    expect(safeLinkHref(href)).toBe(href);
  });
});

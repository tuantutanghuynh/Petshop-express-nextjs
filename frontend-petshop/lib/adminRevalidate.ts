import { sharedRefresh } from './bffClient';

// After an admin save, refresh the cached storefront pages that show it (POST /api/revalidate,
// which checks with the backend that the session cookie belongs to an admin — ADR-029). Called
// right after a successful authFetch, but the access cookie can run out in between (a photo upload, a
// slow save): then the session is renewed through the shared queue and the call made once more. A
// failure is only logged: the save itself succeeded, and the cache expires on its own within 5
// minutes.
export async function revalidateStorefront(tags: Array<'blog' | 'gallery' | 'products' | 'categories' | 'settings' | 'reviews'>): Promise<void> {
  try {
    const send = () => fetch('/api/revalidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tags }),
    });
    let res = await send();
    if ((res.status === 401 || res.status === 403) && (await sharedRefresh())) res = await send();
    if (!res.ok) console.warn('revalidateStorefront: refresh refused', res.status);
  } catch (err) {
    console.warn('revalidateStorefront: refresh failed', err);
  }
}

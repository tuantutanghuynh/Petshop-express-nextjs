import { describe, expect, it } from 'vitest';
import { adminBackendPath } from '../lib/bff/adminPaths';

describe('adminBackendPath', () => {
  it('forwards the admin areas the pages use', () => {
    expect(adminBackendPath(['products', 'admin'])).toBe('/products/admin');
    expect(adminBackendPath(['orders', 'NP-261022-29KVSW', 'confirm-payment'])).toBe('/orders/NP-261022-29KVSW/confirm-payment');
    expect(adminBackendPath(['uploads', 'image'])).toBe('/uploads/image');
    expect(adminBackendPath(['newsletter', 'subscribers', 'export'])).toBe('/newsletter/subscribers/export');
    expect(adminBackendPath(['quote-requests', 'admin'])).toBe('/quote-requests/admin');
  });

  it('allows only "who am I" from the auth area', () => {
    expect(adminBackendPath(['auth', 'me'])).toBe('/auth/me');
    expect(adminBackendPath(['auth', 'refresh'])).toBeNull();
    expect(adminBackendPath(['auth', 'login'])).toBeNull();
    expect(adminBackendPath(['auth', 'logout'])).toBeNull();
    expect(adminBackendPath(['auth', 'me', 'x'])).toBeNull();
  });

  it('refuses areas the admin pages never call', () => {
    expect(adminBackendPath(['cart'])).toBeNull();
    expect(adminBackendPath(['health'])).toBeNull();
    expect(adminBackendPath([])).toBeNull();
  });

  it('refuses paths that try to leave the API or smuggle separators', () => {
    expect(adminBackendPath(['products', '..', 'auth', 'refresh'])).toBeNull();
    expect(adminBackendPath(['products', '.'])).toBeNull();
    expect(adminBackendPath(['products', 'a/b'])).toBeNull();
    expect(adminBackendPath(['products', 'a%2Fb'])).toBeNull();
    expect(adminBackendPath(['products', ''])).toBeNull();
    expect(adminBackendPath(['products', 'a b'])).toBeNull();
  });
});

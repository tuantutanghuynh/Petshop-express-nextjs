import { createElement as h, startTransition, useEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginForm } from '../components/auth/LoginForm';
import { RegisterForm } from '../components/auth/RegisterForm';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { cleanup, render, settle, submit, type } from './helpers/render';

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  opened.length = 0;
});

// The cart context is loaded once, while the visitor is still signed out. If signing in does not
// reload it, /dat-hang opens with "signedOut" and sends the customer straight back to the login.
const opened: string[] = [];
function NextPage() {
  const { status } = useCart();
  useEffect(() => { opened.push(status); }, [status]);
  return null;
}
// Like the Next router: replace() swaps the page in a transition, inside the same provider.
function Site({ form }: { form: ReactNode }) {
  const [moved, setMoved] = useState(false);
  useEffect(() => { nav.replace.mockImplementation(() => startTransition(() => setMoved(true))); }, []);
  return moved ? h(NextPage) : form;
}

function installServer() {
  let signedIn = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/login' || url === '/api/auth/register') signedIn = true;
    const data = url === '/api/cart' ? (signedIn ? { items: [], subtotal: 0, hasIssues: false } : null) : {};
    return new Response(JSON.stringify({ data, meta: null, error: null }), { status: 200 });
  }));
}

describe('signing in updates the cart before moving on', () => {
  it('login', async () => {
    installServer();
    const page = await render(h(CartProvider, null, h(Site, { form: h(LoginForm, { next: '/dat-hang' }) })));
    await settle();

    await type(page, 'email', 'khach@example.com');
    await type(page, 'password', 'Matkhau1!');
    await submit(page);

    expect(nav.replace).toHaveBeenCalledWith('/dat-hang');
    expect(opened).toEqual(['ready']);
  });

  it('register', async () => {
    installServer();
    const page = await render(h(CartProvider, null, h(Site, { form: h(RegisterForm, { next: '/dat-hang' }) })));
    await settle();

    await type(page, 'fullName', 'Khách Thử');
    await type(page, 'email', 'khach@example.com');
    await type(page, 'password', 'Matkhau1!');
    await type(page, 'confirmPassword', 'Matkhau1!');
    await submit(page);

    expect(nav.replace).toHaveBeenCalledWith('/dat-hang');
    expect(opened).toEqual(['ready']);
  });
});

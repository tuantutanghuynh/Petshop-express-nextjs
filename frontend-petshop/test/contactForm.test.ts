import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContactForm } from '../components/contact/ContactForm';
import { cleanup, render, submit, type } from './helpers/render';

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

describe('ContactForm', () => {
  it('shows a server validation error on its field, not as a bare "invalid data"', async () => {
    const details = [{ type: 'field', path: 'phone', msg: 'Số điện thoại tối đa 30 ký tự', location: 'body' }];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: null, meta: null, error: { code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ', details } }), { status: 422 })));
    const page = await render(h(ContactForm));
    await type(page, 'name', 'Hà');
    await type(page, 'email', 'ha@example.com');
    await type(page, 'message', 'Shop có pate không?');
    await submit(page);
    expect(page.querySelector('#f-phone-error')?.textContent).toBe('Số điện thoại tối đa 30 ký tự');
    expect(document.activeElement).toBe(page.querySelector('[name="phone"]'));
    expect(page.textContent).not.toContain('Dữ liệu không hợp lệ');
  });
});

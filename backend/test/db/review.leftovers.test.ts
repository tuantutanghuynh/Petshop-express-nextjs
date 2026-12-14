import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { countRows, withTrigger } from './helpers/db';
import { createAdmin, createBrand, createProduct, createUser } from './helpers/factories';
import { call } from './helpers/http';

// Smaller audit findings left out of waves 1–5 (2026-12-13): S-15, S-16, S-18, T-9.2, T-9.5.

const BAD_URLS = ['javascript:alert(1)', 'data:text/html,x', 'http://tracker.example/a.jpg', '//evil.example/a.jpg', 'a.jpg', ['https://ok.example/a.jpg']];

describe('image addresses', () => {
  it('must be https, or a file this server already holds', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();
    const gallery = (imageUrl: unknown) => call('post', '/api/v1/gallery', { token }).send({ imageUrl, altText: 'Mèo' });
    const cover = (coverImageUrl: unknown) => call('post', '/api/v1/blog', { token }).send({ title: 'A', slug: `a-${Math.random().toString(36).slice(2)}`, content: 'x', coverImageUrl });
    const photo = (url: unknown) => call('post', `/api/v1/products/${product.id}/images`, { token }).send({ url });
    const create = (url: unknown) => call('post', '/api/v1/products', { token }).send({ categoryId: child.id, name: 'P', slug: `p-${Math.random().toString(36).slice(2)}`, variants: [{ sku: Math.random().toString(36), price: 1 }], images: [{ url }] });
    const variantPhoto = (imageUrl: unknown) => call('post', '/api/v1/products', { token }).send({ categoryId: child.id, name: 'P', slug: `p-${Math.random().toString(36).slice(2)}`, variants: [{ sku: Math.random().toString(36), price: 1, imageUrl }] });
    for (const send of [gallery, cover, photo, create, variantPhoto]) {
      for (const url of BAD_URLS) expect((await send(url)).status, JSON.stringify(url)).toBe(422);
      for (const url of ['https://res.cloudinary.com/demo/meo.jpg', '/uploads/meo.jpg']) expect((await send(url)).status, url).toBe(201);
    }
    expect((await cover(null)).status).toBe(201);
    expect((await variantPhoto(null)).status).toBe(201);
  });
});

describe('a manual stock change', () => {
  it('goes in the direction its reason says', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id, { variants: [{ stock: 10 }] });
    const { token } = await createAdmin();
    const adjust = async (reason: string, delta: number) =>
      (await call('post', `/api/v1/products/variants/${product.variants[0].id}/stock-movements`, { token }).send({ type: 'ADJUST', reason, delta, note: 'x' })).status;
    expect(await adjust('PURCHASE', -2)).toBe(422);
    expect(await adjust('RETURN', -2)).toBe(422);
    expect(await adjust('DAMAGED', 2)).toBe(422);
    expect(await adjust('PURCHASE', 2)).toBe(201);
    expect(await adjust('DAMAGED', -2)).toBe(201);
    expect(await adjust('OTHER', -1)).toBe(201);
    expect(await adjust('OTHER', 1)).toBe(201);
  });
});

describe('replacing a gallery photo', () => {
  it('keeps the old file when saving fails', async () => {
    const name = `test-${Date.now()}.jpg`;
    const dir = path.join(__dirname, '../../public/uploads');
    const file = path.join(dir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, 'x');
    try {
      const { token } = await createAdmin();
      const item = await prisma.galleryItem.create({ data: { imageUrl: `/uploads/${name}`, altText: 'Mèo' } });
      const save = () => call('put', `/api/v1/gallery/${item.id}`, { token }).send({ imageUrl: 'https://ok.example/b.jpg', altText: 'Mèo' }).then((r) => r.status);
      expect(await withTrigger('GalleryItem', 'UPDATE', `RAISE EXCEPTION 'disk full'`, save)).toBe(500);
      expect(fs.existsSync(file)).toBe(true);
      expect(await save()).toBe(200);
      expect(fs.existsSync(file)).toBe(false);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

describe('signing up', () => {
  const details = { email: 'moi@example.com', password: 'Secret#123', confirmPassword: 'Secret#123' };
  it('creates no account when the session cannot be created, so trying again works', async () => {
    const register = () => call('post', '/api/v1/auth/register', { brand: null }).send(details).then((r) => r.status);
    expect(await withTrigger('RefreshToken', 'INSERT', `RAISE EXCEPTION 'x'`, register)).toBe(500);
    expect(await countRows('User')).toBe(0);
    expect(await register()).toBe(201);
  });
});

describe('attempts against one account from many addresses', () => {
  // call() uses a new IP every time, so the per-IP limit never applies here.
  it('stops guessing a password after 50 failures, without counting successful sign-ins', async () => {
    const u = await createUser({ email: 'dich@example.com' });
    const login = (password: string, email = u.email) => call('post', '/api/v1/auth/login', { brand: null }).send({ email, password }).then((r) => r.status);
    expect(await login(u.password)).toBe(200);
    for (let i = 0; i < 50; i += 1) expect(await login('Wrong#123')).toBe(401);
    expect(await login('Wrong#123', 'DICH@example.com')).toBe(429);
    const other = await createUser({ email: 'khac@example.com' });
    expect(await login(other.password, other.email)).toBe(200);
  });

  it('sends at most 5 reset emails an hour to one address, known or not', async () => {
    const ask = (email: string) => call('post', '/api/v1/auth/request-password-reset', { brand: null }).send({ email }).then((r) => r.status);
    for (let i = 0; i < 5; i += 1) expect(await ask('khong-co@example.com')).toBe(200);
    expect(await ask('khong-co@example.com')).toBe(429);
  });
});

describe('files in /uploads', () => {
  it('cannot run scripts even when opened directly', async () => {
    const dir = path.join(__dirname, '../../public/uploads');
    const file = path.join(dir, `test-${Date.now()}-csp.svg`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    try {
      const res = await call('get', `/uploads/${path.basename(file)}`, { brand: null });
      expect(res.status).toBe(200);
      expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

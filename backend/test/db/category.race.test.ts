import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { categoryDepth } from '../../utils/categoryTree';
import { withTrigger } from './helpers/db';
import { createAdmin } from './helpers/factories';
import { call } from './helpers/http';

// Two changes to the category tree at the same moment (audit 2026-12-13: T-5).

async function tree() {
  const root = await prisma.category.create({ data: { slug: 'petshop', name: 'Shop' } });
  const a = await prisma.category.create({ data: { slug: 'a', name: 'A', parentId: root.id, sortOrder: 0 } });
  const b = await prisma.category.create({ data: { slug: 'b', name: 'B', parentId: root.id, sortOrder: 1 } });
  const { token } = await createAdmin();
  const as = (m: 'post' | 'patch' | 'delete' | 'put', url: string) => call(m, `/api/v1/categories${url}`, { token });
  const links = () => prisma.category.findMany({ select: { id: true, parentId: true } });
  return { root, a, b, as, links };
}

// Keeps every write open a little, so both requests have read the tree before either commits.
const slowly = <T,>(fn: () => Promise<T>) => withTrigger('Category', 'INSERT OR UPDATE', 'PERFORM pg_sleep(0.2)', fn);

describe('concurrent changes to the tree', () => {
  it('moving A under B and B under A never makes a loop', async () => {
    const t = await tree();
    const results = await slowly(() => Promise.all([
      t.as('patch', `/${t.a.id}`).send({ parentId: t.b.id }),
      t.as('patch', `/${t.b.id}`).send({ parentId: t.a.id }),
    ]));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body.error.code).toBe('CATEGORY_CYCLE');
    const all = await t.links();
    for (const c of all) expect(categoryDepth(all, c.id, t.root.id)).toBeGreaterThanOrEqual(0);
  });

  it('a category deleted while a child is added under it never leaves the child without a parent', async () => {
    const t = await tree();
    const [created, removed] = await slowly(() => Promise.all([
      t.as('post', '').send({ name: 'Con', slug: 'con', parentId: t.a.id }),
      t.as('delete', `/${t.a.id}`),
    ]));
    expect([created.status, removed.status]).toEqual(created.status === 201 ? [201, 409] : [404, 200]);
    const all = await t.links();
    for (const c of all) expect(categoryDepth(all, c.id, t.root.id)).toBeGreaterThanOrEqual(0);
  });

  it('two new categories under one parent get different positions', async () => {
    const t = await tree();
    await slowly(() => Promise.all(['x', 'y'].map((slug) => t.as('post', '').send({ name: slug, slug, parentId: t.a.id }))));
    const rows = await prisma.category.findMany({ where: { parentId: t.a.id }, orderBy: { sortOrder: 'asc' } });
    expect(rows.map((r) => r.sortOrder)).toEqual([0, 1]);
  });
});

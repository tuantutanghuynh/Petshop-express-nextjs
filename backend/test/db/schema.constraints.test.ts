import { describe, expect, it } from 'vitest';
import { issueRefreshToken } from '../../services/token.service';
import { pruneRefreshTokens } from '../../workers/pruneRefreshTokens';
import { countRows, pool } from './helpers/db';
import { createBrand, createUser } from './helpers/factories';

// What the database itself guarantees (audit wave 4, migration 20261213120000), whatever the code does.

const sqlState = (sql: string, params: unknown[] = []) => pool.query(sql, params).then(() => 'ok', (e: { code: string }) => e.code);

describe('categories', () => {
  it('cannot point at a parent that does not exist, nor lose a parent that has children', async () => {
    const { root, child } = await createBrand();
    expect(await sqlState(`UPDATE "Category" SET "parentId" = 'missing' WHERE id = $1`, [child.id])).toBe('23503');
    expect(await sqlState(`DELETE FROM "Category" WHERE id = $1`, [root.id])).toMatch(/^23(001|503)$/);
  });
});

describe('refresh tokens', () => {
  const insert = `INSERT INTO "RefreshToken" (id, "userId", "tokenHash", "expiresAt") VALUES ($1, $2, 'same-hash', now())`;

  it('belong to an existing user, are unique, and go with the account', async () => {
    const u = await createUser();
    expect(await sqlState(insert, ['a', 'missing'])).toBe('23503');
    expect(await sqlState(insert, ['a', u.id])).toBe('ok');
    expect(await sqlState(insert, ['b', u.id])).toBe('23505');
    await pool.query('DELETE FROM "User" WHERE id = $1', [u.id]);
    expect(await countRows('RefreshToken')).toBe(0);
  });

  it('are deleted a month after they expire, not before: a spent one is what reveals a stolen copy', async () => {
    const u = await createUser();
    await issueRefreshToken(u.id);
    await issueRefreshToken(u.id);
    await issueRefreshToken(u.id);
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM "RefreshToken"');
    await pool.query(`UPDATE "RefreshToken" SET "expiresAt" = now() AT TIME ZONE 'UTC' - interval '31 days' WHERE id = $1`, [rows[0].id]);
    await pool.query(`UPDATE "RefreshToken" SET "revokedAt" = now() AT TIME ZONE 'UTC', "expiresAt" = now() AT TIME ZONE 'UTC' - interval '2 days' WHERE id = $1`, [rows[1].id]);
    expect(await pruneRefreshTokens()).toBe(1);
    expect(await countRows('RefreshToken')).toBe(2);
  });
});

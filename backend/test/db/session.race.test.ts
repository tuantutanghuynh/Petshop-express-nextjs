import { afterEach, describe, expect, it } from 'vitest';
import { setMailTransportForTests } from '../../services/email.service';
import { issueRefreshToken } from '../../services/token.service';
import { runConcurrently } from './helpers/concurrency';
import { countRows, withTrigger } from './helpers/db';
import { createUser } from './helpers/factories';
import { call } from './helpers/http';

// Sessions and reset links under an unlucky order of events (audit 2026-12-13: T-1, T-9).

afterEach(() => setMailTransportForTests(null));

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refresh = (refreshToken: string) => call('post', '/api/v1/auth/refresh', { brand: null }).send({ refreshToken }).then((r) => r);

describe('a refresh token used twice', () => {
  it('leaves no session alive, even when the replay lands while the new token is being written', async () => {
    const user = await createUser();
    const token = await issueRefreshToken(user.id);
    const [first, replay] = await withTrigger('RefreshToken', 'INSERT', 'PERFORM pg_sleep(0.4)', async () => {
      const winner = refresh(token);
      await pause(150);
      return Promise.all([winner, refresh(token)]);
    });
    expect(first.status).toBe(200);
    expect(replay.status).toBe(401);
    expect(await countRows('RefreshToken', '"revokedAt" IS NULL')).toBe(0);
    expect((await refresh(first.body.data.refreshToken)).status).toBe(401);
  });

  it('a replay also closes the session that is being renewed at that moment', async () => {
    const user = await createUser();
    const old = await issueRefreshToken(user.id);
    const current = (await refresh(old)).body.data.refreshToken as string;
    await withTrigger('RefreshToken', 'INSERT', 'PERFORM pg_sleep(0.4)', async () => {
      const renewing = refresh(current);
      await pause(150);
      return Promise.all([renewing, refresh(old)]);
    });
    expect(await countRows('RefreshToken', '"revokedAt" IS NULL')).toBe(0);
  });
});

describe('asking for a reset link several times at once', () => {
  it('leaves one working link', async () => {
    setMailTransportForTests({ sendMail: async () => undefined });
    const user = await createUser({ email: 'lan@example.com' });
    const { ok } = await withTrigger('PasswordResetToken', 'INSERT', 'PERFORM pg_sleep(0.1)', () =>
      runConcurrently(3, () => call('post', '/api/v1/auth/request-password-reset', { brand: null }).send({ email: user.email })),
    );
    expect(ok.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await countRows('PasswordResetToken')).toBe(1);
  });
});

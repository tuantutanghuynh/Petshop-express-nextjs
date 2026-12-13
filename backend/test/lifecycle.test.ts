import { describe, expect, it } from 'vitest';
import { trackJob, waitForJobs } from '../utils/lifecycle';

// A deploy stops the server while a background job may be half way (audit F-6.1): the database must
// not be disconnected under it.
describe('waitForJobs', () => {
  it('waits for the jobs still running, including one that fails', async () => {
    const done: string[] = [];
    const job = (name: string, ms: number, fails = false) =>
      trackJob(new Promise<void>((resolve, reject) => setTimeout(() => { done.push(name); if (fails) reject(new Error(name)); else resolve(); }, ms)));
    const failing = job('failing', 10, true).catch(() => undefined);
    void job('slow', 60);
    await waitForJobs();
    await failing;
    expect(done).toEqual(['failing', 'slow']);
  });

  it('returns at once when nothing is running', async () => {
    await waitForJobs();
  });
});

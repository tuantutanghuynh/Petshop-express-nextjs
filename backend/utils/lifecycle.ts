// Set once SIGTERM / SIGINT arrives (bin/www.ts). /health/ready reads it to tell the platform to
// stop sending traffic while in-flight requests finish. Kept apart from bin/www.ts so app.ts can
// read it without importing the entry point that starts the server.
let shuttingDown = false;

export function markShuttingDown(): void {
  shuttingDown = true;
}

export function isShuttingDown(): boolean {
  return shuttingDown;
}

// Background jobs (workers/) running right now. A deploy may arrive in the middle of one; bin/www.ts
// waits for them before it disconnects the database.
const running = new Set<Promise<unknown>>();

export function trackJob<T>(job: Promise<T>): Promise<T> {
  running.add(job);
  const forget = () => running.delete(job);
  job.then(forget, forget);
  return job;
}

export async function waitForJobs(): Promise<void> {
  await Promise.allSettled(running);
}

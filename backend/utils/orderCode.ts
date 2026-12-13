import crypto from 'crypto';
import { Prisma } from '@prisma/client';

const TAIL_LENGTH = 6;
const MAX_TRIES = 3;

// Builds a human-readable order code such as NP-260918-K3F9A2. The date makes support lookups easy;
// the random tail exists so a customer cannot guess someone else's code by adding one to their own,
// which a sequential counter would allow — and which would also leak how many orders the shop
// takes per day. Six base-36 characters give about two billion equally likely codes per day, and the
// unique index on the column is the real guarantee if two ever collide (see withFreshCode).
export function generateOrderCode(): string {
  const d = new Date();
  const date = [
    String(d.getFullYear()).slice(2),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('');
  const tail = crypto.randomInt(0, 36 ** TAIL_LENGTH).toString(36).toUpperCase().padStart(TAIL_LENGTH, '0');
  return `NP-${date}-${tail}`;
}

function isCodeTaken(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && JSON.stringify(err.meta ?? {}).includes('"code"');
}

// Runs a checkout, and runs it again from the start if its code turned out to be taken. PostgreSQL
// aborts the whole transaction on that error, so nothing of the failed try is left behind.
export async function withFreshCode<T>(placeOrder: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await placeOrder();
    } catch (err) {
      if (attempt >= MAX_TRIES || !isCodeTaken(err)) throw err;
    }
  }
}

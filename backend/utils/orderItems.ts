// The one order in which every order flow (checkout, confirm, cancel, expiry) takes variant rows. Two
// transactions touching the same products then queue behind each other; with different orders each
// could hold what the other waits for, a deadlock PostgreSQL resolves by killing one of them.
// Compared in JavaScript on purpose: the database may sort text by other rules (its collation).
export function inLockOrder<T extends { variantId: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => ((a.variantId ?? '') < (b.variantId ?? '') ? -1 : 1));
}

// False for a line whose variant or product was deleted while it was being read. Prisma loads a line,
// its variant and its product with separate statements, so one deleted in between comes back as null
// although the types say it cannot.
export function hasProduct(line: { variant: { product: unknown } | null }): boolean {
  return Boolean(line.variant?.product);
}

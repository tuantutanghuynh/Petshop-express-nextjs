import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from './prisma';

// Lifecycle of refresh tokens: issuing, rotating and revoking them. Unlike access tokens,
// these are stored in the database so a session can actually be killed, and they implement
// rotation with reuse detection — the mechanism that limits the damage of a stolen token.

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày

// Hashes a raw token with SHA-256 before it touches the database. Only the hash is stored,
// so a leaked database dump cannot be replayed as valid sessions — the same reasoning as
// hashing passwords. SHA-256 is enough here (unlike for passwords, where bcrypt is used)
// because the token is 80 hex characters of cryptographic randomness, not a guessable
// secret, so slow hashing buys nothing against brute force.
function hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// Creates a new refresh token for a user and stores only its hash with a 7-day expiry.
// Returns the raw token, which is the one and only time it exists in plaintext — it goes to
// the client and can never be recovered from the database afterwards. The value comes from
// `crypto.randomBytes` rather than a JWT because this token carries no claims; it is just
// an opaque lookup key, which keeps it short and makes revocation a simple row update.
export async function issueRefreshToken(userId: string, db: Prisma.TransactionClient = prisma): Promise<string> {
    const rawToken = crypto.randomBytes(40).toString('hex');

    await db.refreshToken.create({
        data: {
            userId,
            tokenHash: hashToken(rawToken),
            expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
        }
    });

    return rawToken;
}

// Exchanges a valid refresh token for a brand new one, returning `{ userId, rawToken }`, or
// `null` for any token that must be rejected. The lookup deliberately ignores revocation
// status at first, because finding an already-revoked token is the signal that matters: a
// revoked token can only be replayed by someone who kept a copy, so every active session of
// that user is revoked immediately and the caller is forced to log in again. A valid token
// is revoked before a replacement is issued, so each refresh token is usable exactly once
// and a stolen one stops working as soon as the real user refreshes.
//
// Everything happens in one transaction behind a lock on the user's row, so all rotations of one
// account run one after another. Revoking and issuing used to be two separate statements: a replay
// landing between them revoked every session and then the new token was written, alive. The lock
// also covers the other order, a replay of an older token while the current one is being renewed.
export async function rotateRefreshToken(rawToken: string): Promise<{ userId: string; rawToken: string } | null> {
    const tokenHash = hashToken(rawToken);

    const record = await prisma.refreshToken.findFirst({
        where: { tokenHash }
    });

    if (!record) {
        return null;
    }

    const { id, userId } = record;
    return prisma.$transaction(async (tx) => {
        await lockUser(tx, userId);

        // Spend the token with a conditional update and check that THIS call is the one that did it.
        // The read above is only a snapshot; matching no row means the token is already spent or
        // has expired.
        const { count } = await tx.refreshToken.updateMany({
            where: { id, revokedAt: null, expiresAt: { gt: new Date() } },
            data: { revokedAt: new Date() },
        });

        if (count !== 1) {
            const spent = await tx.refreshToken.count({ where: { id, revokedAt: { not: null } } });
            if (spent > 0) {
                await tx.refreshToken.updateMany({
                    where: { userId, revokedAt: null },
                    data: { revokedAt: new Date() }
                });
            }
            return null;
        }

        return { userId, rawToken: await issueRefreshToken(userId, tx) };
    });
}

// Makes everything that changes one account's tokens run one after another, until the transaction
// ends. NO KEY UPDATE rather than UPDATE, so placing an order (which only references the user) does
// not have to wait.
export async function lockUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
}

// Marks a single refresh token as revoked, which is what logging out does. It uses
// `updateMany` filtered on `revokedAt: null` so calling it twice is harmless and an already
// revoked token is left untouched — re-stamping the timestamp would erase when the session
// actually ended. Note it stays silent when no row matches: a logout request carrying a
// bogus token should not leak whether that token ever existed.
export async function revokeRefreshToken(rawToken: string): Promise<void> {
    const tokenHash = hashToken(rawToken);

    await prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
    });
}

export default { issueRefreshToken, rotateRefreshToken, revokeRefreshToken };

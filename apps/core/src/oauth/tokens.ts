// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import * as v from 'valibot';

export const accessTokenSeconds = 600;
const audience = 'hestia-core';
/** How long a renewal may be repeated. */
const graceSeconds = 60;
const daySeconds = 24 * 60 * 60;
/** How long an access may lie unused. Long, since its end costs a person a sign-in, but not for ever. */
const idleSeconds = 180 * daySeconds;

/** What a person has allowed one app on one device. */
export interface Grant {
  readonly id: string;
  readonly clientId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly spaceId: string;
  readonly domain: string;
  /** Separated by spaces, as in the token. */
  readonly scopes: string;
  /** The person was removed: 1 if so. */
  readonly readOnly: number;
}

export interface IssuedGrant {
  readonly grant: Grant;
  readonly refreshToken: string;
}

/** 256 random bits in base64url, for what only its holder may know. */
export const newSecret = () => randomBytes(32).toString('base64url');
export const hash = (secret: string) => createHash('sha256').update(secret).digest();

/** The grant with this ID, unless it has ended or its person is suspended. */
export function findGrant(control: Database, id: string): Grant | null {
  return control
    .query<Grant, [string]>(
      `SELECT grants.id, client_id AS clientId, user_id AS userId, org_id AS orgId,
         space_id AS spaceId, domain, scopes, users.status = 'removed' AS readOnly
       FROM grants JOIN users ON users.id = grants.user_id
       WHERE grants.id = ? AND revoked_at IS NULL AND users.status IN ('active', 'removed')`,
    )
    .get(id);
}

export function endGrant(control: Database, id: string, seconds: number): void {
  control
    .query('UPDATE grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(seconds, id);
}

/** Ends what nobody has used for half a year: a token on a forgotten device or in an old copy of one (RFC 9700, 4.14.2). */
export function endIdleGrants(control: Database, seconds: number): void {
  const since = seconds - idleSeconds;
  control
    .query(
      `UPDATE grants SET revoked_at = ?
       WHERE revoked_at IS NULL AND created_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM refresh_tokens WHERE grant_id = grants.id AND created_at >= ?
         )`,
    )
    .run(seconds, since, since);
}

export function addRefreshToken(control: Database, grantId: string, seconds: number): string {
  const token = newSecret();
  control
    .query('INSERT INTO refresh_tokens (hash, grant_id, created_at) VALUES (?, ?, ?)')
    .run(hash(token), grantId, seconds);
  return token;
}

/**
 * Replaces a refresh token by its successor; null if it is not good. A second use ends the grant: one of the two
 * users is a thief, and nobody can tell which. Unless it comes within a minute and nobody has used the successor.
 */
export function rotateRefreshToken(
  control: Database,
  presented: { readonly token: string; readonly clientId: string },
  now: () => number,
): IssuedGrant | null {
  const seconds = Math.floor(now() / 1000);
  const tokenHash = hash(presented.token);
  // Returns null instead of throwing, which would undo the end of the grant.
  return control
    .transaction(() => {
      const row = control
        .query<
          { grantId: string; usedAt: number | null; unusedSuccessor: Uint8Array | null },
          [Uint8Array]
        >(
          `SELECT token.grant_id AS grantId, token.used_at AS usedAt,
             successor.hash AS unusedSuccessor
           FROM refresh_tokens AS token
           LEFT JOIN refresh_tokens AS successor
             ON successor.hash = token.replaced_by AND successor.used_at IS NULL
           WHERE token.hash = ?`,
        )
        .get(tokenHash);
      if (!row) return null;
      const { grantId, usedAt, unusedSuccessor } = row;
      // The answer was probably lost: docs/adr/0024.
      const repeated = usedAt !== null && seconds - usedAt <= graceSeconds && unusedSuccessor;
      if (usedAt !== null && !repeated) {
        endGrant(control, grantId, seconds);
        return null;
      }
      const grant = findGrant(control, grantId);
      if (!grant || grant.clientId !== presented.clientId) return null;
      if (repeated) {
        // Used, and without a successor of its own: should it turn up after all, there are two holders.
        control
          .query('UPDATE refresh_tokens SET used_at = ? WHERE hash = ?')
          .run(seconds, repeated);
      }
      // By then nobody waits for an answer any more, and for a thief they are as useless as unknown ones.
      control.query('DELETE FROM refresh_tokens WHERE used_at < ?').run(seconds - daySeconds);
      control.query('DELETE FROM codes WHERE expires_at < ?').run(seconds - daySeconds);
      const refreshToken = addRefreshToken(control, grant.id, seconds);
      // The first use counts for the time, so that nobody can stay in it by repeating.
      control
        .query(
          'UPDATE refresh_tokens SET used_at = coalesce(used_at, ?), replaced_by = ? WHERE hash = ?',
        )
        .run(seconds, hash(refreshToken), tokenHash);
      return { grant, refreshToken };
    })
    .immediate();
}

/** Ends the access a refresh token belongs to, also with one that is used up already: a renewal may be under way. */
export function revokeRefreshToken(
  control: Database,
  { token, clientId }: { readonly token: string; readonly clientId: string },
  seconds: number,
): void {
  const row = control
    .query<{ grantId: string }, [Uint8Array, string]>(
      `SELECT grants.id AS grantId FROM refresh_tokens JOIN grants ON grants.id = grant_id
       WHERE hash = ? AND client_id = ?`,
    )
    .get(hash(token), clientId);
  if (row) endGrant(control, row.grantId, seconds);
}

const Claims = v.object({ grant: v.string(), exp: v.number() });
export type Claims = v.InferOutput<typeof Claims>;

/**
 * Signs an access token for the grant, which it only names: whose data it reaches and what it may do is looked up at
 * each request. `nowMs` is in milliseconds.
 */
export function signAccessToken(
  key: Uint8Array,
  issuer: string,
  grant: Grant,
  nowMs: number,
): Promise<string> {
  const seconds = Math.floor(nowMs / 1000);
  return new SignJWT({ grant: grant.id })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(seconds)
    .setExpirationTime(seconds + accessTokenSeconds)
    .sign(key);
}

/** What the token says, or null if it is not ours, not for us or expired. The grant is for the caller to check. */
export async function verifyAccessToken(
  key: Uint8Array,
  issuer: string,
  token: string,
  nowMs: number,
): Promise<Claims | null> {
  const verified = await jwtVerify(token, key, {
    issuer,
    audience,
    algorithms: ['HS256'],
    // Without this a token that names no end would last for ever.
    requiredClaims: ['exp'],
    currentDate: new Date(nowMs),
  }).catch(() => null);
  const claims = v.safeParse(Claims, verified?.payload);
  return claims.success ? claims.output : null;
}

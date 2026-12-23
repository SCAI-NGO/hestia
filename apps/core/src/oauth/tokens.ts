// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import * as v from 'valibot';
import type { SigningKey } from './keys.ts';

export const accessTokenSeconds = 600;
const audience = 'hestia-core';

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
}

export interface IssuedGrant {
  readonly grant: Grant;
  readonly refreshToken: string;
}

/** 256 random bits in base64url, for what only its holder may know. */
export const newSecret = () => randomBytes(32).toString('base64url');
export const hash = (secret: string) => createHash('sha256').update(secret).digest();

/** The grant with this ID, unless it has ended or its person is not active. */
export function findGrant(control: Database, id: string): Grant | null {
  return control
    .query<Grant, [string]>(
      `SELECT grants.id, client_id AS clientId, user_id AS userId, org_id AS orgId,
         space_id AS spaceId, domain, scopes
       FROM grants JOIN users ON users.id = grants.user_id
       WHERE grants.id = ? AND revoked_at IS NULL AND users.status = 'active'`,
    )
    .get(id);
}

export function endGrant(control: Database, id: string, seconds: number): void {
  control
    .query('UPDATE grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(seconds, id);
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
 * users is a thief, and nobody can tell which.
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
        .query<{ grantId: string; usedAt: number | null }, [Uint8Array]>(
          'SELECT grant_id AS grantId, used_at AS usedAt FROM refresh_tokens WHERE hash = ?',
        )
        .get(tokenHash);
      if (!row) return null;
      if (row.usedAt !== null) {
        endGrant(control, row.grantId, seconds);
        return null;
      }
      const grant = findGrant(control, row.grantId);
      if (!grant || grant.clientId !== presented.clientId) return null;
      control.query('UPDATE refresh_tokens SET used_at = ? WHERE hash = ?').run(seconds, tokenHash);
      return { grant, refreshToken: addRefreshToken(control, grant.id, seconds) };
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

const Claims = v.object({
  sub: v.string(),
  org: v.string(),
  space: v.string(),
  domain: v.string(),
  scope: v.string(),
  grant: v.string(),
  exp: v.number(),
});
export type Claims = v.InferOutput<typeof Claims>;

/** Signs an access token for the grant. `nowMs` is in milliseconds. */
export function signAccessToken(
  { privateKey }: SigningKey,
  issuer: string,
  grant: Grant,
  nowMs: number,
): Promise<string> {
  const seconds = Math.floor(nowMs / 1000);
  return new SignJWT({
    org: grant.orgId,
    space: grant.spaceId,
    domain: grant.domain,
    scope: grant.scopes,
    client_id: grant.clientId,
    grant: grant.id,
  })
    .setProtectedHeader({ alg: 'ES256', kid: privateKey.kid ?? '' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(grant.userId)
    .setIssuedAt(seconds)
    .setExpirationTime(seconds + accessTokenSeconds)
    .sign(privateKey);
}

/** What the token says, or null if it is not ours, not for us or expired. The grant is for the caller to check. */
export async function verifyAccessToken(
  { publicKey }: SigningKey,
  issuer: string,
  token: string,
  nowMs: number,
): Promise<Claims | null> {
  const verified = await jwtVerify(token, publicKey, {
    issuer,
    audience,
    algorithms: ['ES256'],
    // Without this a token that names no end would last for ever.
    requiredClaims: ['exp'],
    currentDate: new Date(nowMs),
  }).catch(() => null);
  const claims = v.safeParse(Claims, verified?.payload);
  return claims.success ? claims.output : null;
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import type { Scope } from 'hestia-protocol';
import type { Session } from '../auth/sessions.ts';
import { newId } from '../db/migrate.ts';
import { ApiError } from '../http/errors.ts';
import { type Client, otherOrigins } from './clients.ts';
import {
  addRefreshToken,
  endGrant,
  findGrant,
  hash,
  type IssuedGrant,
  newSecret,
} from './tokens.ts';

const codeSeconds = 60;

/**
 * Lets the app into the person's data and returns the code it can fetch its tokens with. `shown` are the other origins
 * the person was warned about: if there are others by now, they have not agreed to this.
 */
export function approve(
  control: Database,
  client: Client,
  { userId, orgId, spaceId }: Session,
  request: {
    readonly scopes: readonly Scope[];
    readonly challenge: string;
    readonly shown: readonly string[];
  },
  now: () => number,
): string {
  const code = newSecret();
  const grantId = newId();
  const seconds = Math.floor(now() / 1000);
  control
    .transaction(() => {
      const current = otherOrigins(control, client, userId);
      if (current.toSorted().join(' ') !== request.shown.toSorted().join(' ')) {
        throw new ApiError(
          409,
          'request_changed',
          'Something has changed since this page was opened. Load it again.',
        );
      }
      control
        .query('UPDATE clients SET approved_at = ? WHERE id = ? AND approved_at IS NULL')
        .run(seconds, client.id);
      control
        .query(
          `INSERT INTO grants (id, client_id, user_id, space_id, domain, scopes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(grantId, client.id, userId, spaceId, client.domain, request.scopes.join(' '), seconds);
      control
        .query(
          `INSERT INTO codes (hash, grant_id, challenge, redirect_uri, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(hash(code), grantId, request.challenge, client.redirectUri, seconds + codeSeconds);
      control
        .query(
          `INSERT INTO audit_log (id, at, org_id, actor_user_id, event)
           VALUES (?, ?, ?, ?, 'app.approved')`,
        )
        .run(newId(), seconds, orgId, userId);
    })
    .immediate();
  return code;
}

interface CodeRow {
  readonly grantId: string;
  readonly challenge: string;
  readonly redirectUri: string;
  readonly expiresAt: number;
  readonly used: number;
}

/** Exchanges a code for the grant's first refresh token; null if it is not good. A second use ends the grant. */
export function redeemCode(
  control: Database,
  presented: {
    readonly code: string;
    readonly clientId: string;
    readonly redirectUri: string;
    readonly verifier: string;
  },
  now: () => number,
): IssuedGrant | null {
  const seconds = Math.floor(now() / 1000);
  // Returns null instead of throwing, which would undo the end of the grant.
  return control
    .transaction(() => {
      // Each grant has one code, so the code has been used once the grant has a refresh token.
      const row = control
        .query<CodeRow, [Uint8Array]>(
          `SELECT grant_id AS grantId, challenge, redirect_uri AS redirectUri,
             expires_at AS expiresAt,
             EXISTS (SELECT 1 FROM refresh_tokens WHERE grant_id = codes.grant_id) AS used
           FROM codes WHERE hash = ?`,
        )
        .get(hash(presented.code));
      if (!row) return null;
      // Before anything else is checked: whoever sent it, a used code has got into the wrong hands.
      if (row.used) {
        endGrant(control, row.grantId, seconds);
        return null;
      }
      const grant = findGrant(control, row.grantId);
      if (
        !grant ||
        grant.clientId !== presented.clientId ||
        row.expiresAt <= seconds ||
        row.redirectUri !== presented.redirectUri ||
        row.challenge !== hash(presented.verifier).toString('base64url')
      ) {
        return null;
      }
      return { grant, refreshToken: addRefreshToken(control, grant.id, seconds) };
    })
    .immediate();
}

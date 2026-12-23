// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import {
  type EnvelopeResult,
  type EnvelopesResponse,
  envelopeLimits,
  type KeyEnvelope,
} from 'hestia-protocol';
import { ApiError } from '../http/errors.ts';
import type { RecordScope } from '../records/store.ts';

const where = 'WHERE space = ? AND domain = ?';

/** Whoever asks, the expired ones go first, so that none is ever given out or counted. */
export function removeExpired(db: Database, seconds: number): void {
  db.query('DELETE FROM envelopes WHERE expires_at <= ?').run(seconds);
}

export function listEnvelopes(
  db: Database,
  { space, domain }: RecordScope,
  seconds: number,
): EnvelopesResponse['envelopes'] {
  removeExpired(db, seconds);
  return db
    .query<EnvelopesResponse['envelopes'][number], [string, string]>(
      `SELECT label, rev, expires_at AS expiresAt FROM envelopes ${where} ORDER BY label`,
    )
    .all(space, domain);
}

export function getEnvelope(
  db: Database,
  { space, domain }: RecordScope,
  label: string,
  seconds: number,
): KeyEnvelope | null {
  removeExpired(db, seconds);
  const row = db
    .query<Omit<KeyEnvelope, 'body'> & { body: Uint8Array }, [string, string, string]>(
      `SELECT label, rev, expires_at AS expiresAt, body FROM envelopes ${where} AND label = ?`,
    )
    .get(space, domain, label);
  return row && { ...row, body: Buffer.from(row.body).toString('base64url') };
}

/**
 * Writes the envelope if `base` is its current revision, 0 meaning that there is none. It counts as stored, but
 * no limit refuses it: without its keys an app could not even shut out a lost device. There are few, and they are small.
 */
export function putEnvelope(
  db: Database,
  scope: RecordScope,
  { label, base, body, expiresAt }: Omit<KeyEnvelope, 'rev'> & { readonly base: number },
  seconds: number,
): EnvelopeResult {
  const { space, domain } = scope;
  return db
    .transaction((): EnvelopeResult => {
      const current = getEnvelope(db, scope, label, seconds);
      if ((current?.rev ?? 0) !== base) return { status: 'conflict', current };
      const count = db
        .query<{ n: number }, [string, string]>(`SELECT count(*) AS n FROM envelopes ${where}`)
        .get(space, domain)?.n;
      if (!current && (count ?? 0) >= envelopeLimits.count) {
        throw new ApiError(
          400,
          'too_many_envelopes',
          `An app may keep at most ${envelopeLimits.count} key envelopes.`,
        );
      }
      const { rev } = db
        .query<{ rev: number }, [string, string]>(
          `INSERT INTO sequences (space, domain, last) VALUES (?, ?, 0)
           ON CONFLICT DO UPDATE SET envelopes = envelopes + 1 RETURNING envelopes AS rev`,
        )
        .get(space, domain) as { rev: number };
      db.query(
        `INSERT INTO envelopes (space, domain, label, body, expires_at, rev)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at,
           rev = excluded.rev`,
      ).run(space, domain, label, Buffer.from(body, 'base64url'), expiresAt, rev);
      return { status: 'ok', rev };
    })
    .immediate();
}

export function deleteEnvelope(db: Database, { space, domain }: RecordScope, label: string): void {
  db.query(`DELETE FROM envelopes ${where} AND label = ?`).run(space, domain, label);
}

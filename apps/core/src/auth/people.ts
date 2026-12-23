// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import type { Role } from 'hestia-protocol';
import { newId } from '../db/migrate.ts';
import { ApiError } from '../http/errors.ts';

/** For how long someone who was removed can still fetch what is theirs. */
export const graceSeconds = 30 * 24 * 60 * 60;

/** One spelling for all the ways to type a username. Throws `bad_username` if it is none. */
export function normaliseUsername(raw: string): string {
  const username = raw.normalize('NFKC').trim().toLowerCase();
  if (!/^[\p{L}\p{Nd}._-]{1,64}$/u.test(username)) {
    throw new ApiError(
      400,
      'bad_username',
      'A username has 1 to 64 letters, digits, dots, underscores or hyphens.',
    );
  }
  return username;
}

/** An account with a space of its own. For within a transaction. */
export function addPerson(
  control: Database,
  person: {
    readonly id: string;
    readonly orgId: string;
    readonly username: string;
    readonly record: string;
    readonly role: Role;
    readonly seconds: number;
  },
): void {
  const { id, orgId, username, record, role, seconds } = person;
  control
    .query(
      `INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
    )
    .run(id, orgId, username, record, role, seconds);
  control
    .query('INSERT INTO spaces (id, org_id, owner_user_id) VALUES (?, ?, ?)')
    .run(newId(), orgId, id);
}

/** What the person's password is checked against, or null if there is no such person or they are suspended. */
export function recordOf(control: Database, userId: string): string | null {
  const row = control
    .query<{ record: string }, [string]>(
      "SELECT opaque_record AS record FROM users WHERE id = ? AND status <> 'suspended'",
    )
    .get(userId);
  return row?.record ?? null;
}

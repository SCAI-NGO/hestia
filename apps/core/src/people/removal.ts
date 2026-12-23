// SPDX-License-Identifier: AGPL-3.0-only

import type { AppDeps } from '../app.ts';
import { graceSeconds } from '../auth/people.ts';

/**
 * Deletes whoever was removed 30 days ago, with everything of theirs. What they have stored goes first and the account
 * last, so that the next hour goes on with it if this breaks off.
 */
export function deleteRemoved(
  { control, tenants, blobs }: Pick<AppDeps, 'control' | 'tenants' | 'blobs'>,
  now: () => number,
): void {
  const due = control
    .query<{ id: string; orgId: string; spaceId: string }, [number]>(
      `SELECT users.id, users.org_id AS orgId, spaces.id AS spaceId
       FROM users JOIN spaces ON spaces.owner_user_id = users.id
       WHERE status = 'removed' AND removed_at <= ?`,
    )
    .all(Math.floor(now() / 1000) - graceSeconds);
  for (const { id, orgId, spaceId } of due) {
    blobs.deleteSpace(orgId, spaceId);
    tenants.use(orgId, (db) => {
      db.transaction(() => {
        for (const table of ['records', 'envelopes', 'sequences', 'usage']) {
          db.query(`DELETE FROM ${table} WHERE space = ?`).run(spaceId);
        }
      }).immediate();
    });
    control
      .transaction(() => {
        for (const sql of [
          'DELETE FROM codes WHERE grant_id IN (SELECT id FROM grants WHERE user_id = ?)',
          'DELETE FROM refresh_tokens WHERE grant_id IN (SELECT id FROM grants WHERE user_id = ?)',
          'DELETE FROM grants WHERE user_id = ?',
          'DELETE FROM sessions WHERE user_id = ?',
          'DELETE FROM homes WHERE owner_user_id = ?',
          'DELETE FROM proxy_targets WHERE user_id = ?',
          'DELETE FROM invitations WHERE user_id = ?1 OR created_by = ?1',
          // Which apps they let in. What admins did stays, without a name.
          "DELETE FROM audit_log WHERE actor_user_id = ? AND event NOT GLOB 'person.*'",
          'DELETE FROM spaces WHERE owner_user_id = ?',
          'DELETE FROM users WHERE id = ?',
        ]) {
          control.query(sql).run(id);
        }
      })
      .immediate();
  }
}

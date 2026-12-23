// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { removeExpired } from '../envelopes/store.ts';
import { forgetUnusedHomes } from '../homes/homes.ts';
import { endIdleGrants } from '../oauth/tokens.ts';
import { forgetOldInvitationsAndEvents } from '../people/people.ts';
import { forgetUnansweredTargets } from '../targets/targets.ts';
import type { TenantPool } from './pool.ts';

/**
 * For once an hour. An envelope that nobody asks for would outlive its end, and SQLite's log still holds what was
 * deleted since it was last emptied. Pages the databases no longer use are overwritten at once (`openDatabase`).
 */
export function tidy(control: Database, tenants: TenantPool, now: () => number): void {
  const seconds = Math.floor(now() / 1000);
  endIdleGrants(control, seconds);
  forgetUnusedHomes(control, seconds);
  forgetUnansweredTargets(control, seconds);
  forgetOldInvitationsAndEvents(control, seconds);
  const organisations = control.query<{ id: string }, []>('SELECT id FROM organisations').all();
  for (const { id } of organisations) {
    tenants.use(id, (db) => {
      removeExpired(db, seconds);
      emptyLog(db);
    });
  }
  emptyLog(control);
}

function emptyLog(db: Database): void {
  // Whoever reads just now, such as a backup, is not waited for: there is a next time.
  const { timeout } = db.query('PRAGMA busy_timeout').get() as { timeout: number };
  db.run('PRAGMA busy_timeout = 0');
  try {
    db.query('PRAGMA wal_checkpoint(TRUNCATE)').get();
  } finally {
    db.run(`PRAGMA busy_timeout = ${timeout}`);
  }
}

// SPDX-License-Identifier: AGPL-3.0-only

// What the control database and the organisations' databases have in common.
import { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** A random 128-bit ID in base64url. */
export function newId(): string {
  return randomBytes(16).toString('base64url');
}

/**
 * Brings the schema up to date. `PRAGMA user_version` counts the steps already run, so a released
 * step is never edited: a change is a new step.
 */
export function migrate(db: Database, steps: readonly string[]): void {
  // Immediate: another process must not run the same steps between our reading and our writing.
  db.transaction(() => {
    const row = db.query<{ user_version: number }, []>('PRAGMA user_version').get();
    const version = row?.user_version ?? 0;
    if (version > steps.length) {
      throw new Error('the database was written by a newer version');
    }
    if (version === steps.length) return;
    for (const step of steps.slice(version)) db.run(step);
    db.run(`PRAGMA user_version = ${steps.length}`);
  }).immediate();
}

/** For a folder that existed already, such as a volume: `mkdir` gives its mode to new ones only. */
function closeToOthers(folder: string): void {
  try {
    chmodSync(folder, 0o700);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    const user = process.getuid?.();
    throw new Error(`${folder} must belong to the user the server runs as (ID ${user})`, {
      cause: error,
    });
  }
}

/** Opens `file` in `folder`, creating both if need be, for the owner only and with durable commits. */
export function openDatabase(folder: string, file: string, steps: readonly string[]): Database {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  closeToOthers(folder);
  const db = new Database(join(folder, file));
  try {
    // First, since switching to WAL already needs a lock.
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA foreign_keys = ON');
    db.run('PRAGMA synchronous = FULL');
    // SQLite only marks what is deleted as free, and a copy of the file would still hold it.
    db.run('PRAGMA secure_delete = ON');
    migrate(db, steps);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

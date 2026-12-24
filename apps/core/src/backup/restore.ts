// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { openControl } from '../db/control.ts';
import { newId } from '../db/migrate.ts';
import { openTenant } from '../db/tenant.ts';
import type { Manifest } from './backup.ts';
import type { Entry } from './tar.ts';
import { readBackup, verify } from './verify.ts';

const staging = '.restore';

/** Throws if a restore has not come to its end: what is in the folder may be half of one state and half of another. */
export function refuseHalfRestored(dataDir: string): void {
  if (existsSync(join(dataDir, staging))) {
    throw new Error('A restore was interrupted. Run it again before you start the server.');
  }
}

/** What stands in the way of a restore. The message is for the operator. */
export class CannotRestore extends Error {}

interface Options {
  readonly dataDir: string;
  readonly source: AsyncIterable<Uint8Array>;
  /** Whether what is there may be put aside. */
  readonly replace: boolean;
  readonly now: () => number;
}

export interface Restored {
  readonly manifest: Manifest;
  /** Where what was there before is now, if there was anything. */
  readonly before: string | undefined;
  /** Files that were damaged before the backup was made. */
  readonly problems: string[];
}

/** Puts a backup in the place of what is there. Nothing changes before all of it has been read and checked. */
export async function restore({ dataDir, source, replace, now }: Options): Promise<Restored> {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const people = peopleIn(dataDir);
  if (people > 0 && !replace) {
    throw new CannotRestore(
      'There is a server with accounts in this folder already. With --replace it is put aside, not deleted.',
    );
  }
  const folder = join(dataDir, staging);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { mode: 0o700 });
  let manifest: Manifest;
  let problems: string[];
  try {
    manifest = await readBackup(source, (entry) => unpack(folder, entry));
    ({ problems } = await verify(folder));
    if (problems.some((problem) => /sqlite is damaged$/.test(problem))) {
      throw new CannotRestore('A database in the backup is damaged.');
    }
    makeNew(folder, now);
  } catch (error) {
    // Nothing has been touched yet, so the server may start again as it was.
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }

  const before = putAside(dataDir, people > 0, now);
  for (const name of readdirSync(folder)) renameSync(join(folder, name), join(dataDir, name));
  await syncFolder(dataDir);
  rmSync(folder, { recursive: true });
  await syncFolder(dataDir);
  return { manifest, before, problems };
}

/** How many accounts there are. Throws while a server runs on the folder. */
function peopleIn(dataDir: string): number {
  const path = join(dataDir, 'control.sqlite');
  if (!existsSync(path)) return 0;
  const db = new Database(path);
  try {
    db.run('PRAGMA busy_timeout = 1000');
    try {
      // SQLite allows this to nobody but the only one who has the database open.
      const { journal_mode: mode } = db.query('PRAGMA journal_mode = DELETE').get() as {
        journal_mode: string;
      };
      if (mode !== 'delete') throw new Error(mode);
    } catch {
      throw new CannotRestore('The server is running. Stop it first: docker compose stop core');
    }
    return db.query<{ n: number }, []>('SELECT count(*) AS n FROM users').get()?.n ?? 0;
  } finally {
    db.close();
  }
}

async function unpack(folder: string, { name, content }: Entry): Promise<void> {
  const path = join(folder, name);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const file = await open(path, 'wx', 0o600);
  try {
    for await (const piece of content) await file.writeFile(piece);
    await file.sync();
  } finally {
    await file.close();
  }
}

/**
 * Makes an old state a new beginning. The epoch tells every device to compare everything, and to bring back what the
 * server has lost. And nobody is let in by what was true then: whoever was locked out since stays outside.
 */
function makeNew(folder: string, now: () => number): void {
  const seconds = Math.floor(now() / 1000);
  const control = openControl(folder);
  try {
    control
      .transaction(() => {
        control.query('UPDATE grants SET revoked_at = ? WHERE revoked_at IS NULL').run(seconds);
        for (const table of ['sessions', 'codes', 'refresh_tokens', 'invitations']) {
          control.run(`DELETE FROM ${table}`);
        }
        control.run("DELETE FROM settings WHERE key = 'setup_token'");
      })
      .immediate();
    const spaces = control.query<{ id: string }, []>('SELECT id FROM spaces').all();
    const orgs = join(folder, 'orgs');
    for (const org of existsSync(orgs) ? readdirSync(orgs) : []) {
      const db = openTenant(join(orgs, org));
      try {
        db.transaction(() => {
          db.query('UPDATE meta SET epoch = ?').run(newId());
          db.run('UPDATE sequences SET epoch = NULL');
          db.run('DELETE FROM uploads');
          // Of somebody who was deleted at the moment the backup was made.
          const known = JSON.stringify(spaces.map(({ id }) => id));
          for (const table of ['records', 'envelopes', 'blobs', 'sequences', 'usage']) {
            db.query(
              `DELETE FROM ${table} WHERE space NOT IN (SELECT value FROM json_each(?))`,
            ).run(known);
          }
        }).immediate();
      } finally {
        db.close();
      }
    }
  } finally {
    control.close();
  }
}

/** Moves what is there out of the way. What nobody has used yet goes. */
function putAside(dataDir: string, isWorth: boolean, now: () => number): string | undefined {
  const day = new Date(now()).toISOString().slice(0, 19).replace(/\D/g, '');
  const aside = join(dataDir, `replaced-${day}`);
  // The accounts last: a restore killed in between finds them again, and does not take the rest for nobody's.
  const own = readdirSync(dataDir)
    .filter((name) => /^(control\.sqlite|orgs$)/.test(name))
    .sort()
    .reverse();
  if (own.length === 0) return undefined;
  mkdirSync(aside, { mode: 0o700 });
  for (const name of own) renameSync(join(dataDir, name), join(aside, name));
  if (isWorth) return aside;
  rmSync(aside, { recursive: true });
  return undefined;
}

async function syncFolder(folder: string): Promise<void> {
  const handle = await open(folder, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

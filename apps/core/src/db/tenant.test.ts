// SPDX-License-Identifier: AGPL-3.0-only

// The first three tests carry over the points of Chatsundere's apps/sync-service/tests/db.test.ts (commit 0fab153).
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTenant } from './tenant.ts';

let dir: string;
const opened: Database[] = [];
const open = (name: string) => {
  const db = openTenant(join(dir, name));
  opened.push(db);
  return db;
};
const epochs = (db: Database) => db.query<{ epoch: string }, []>('SELECT epoch FROM meta').all();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hestia-tenant-'));
});
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('one epoch per database, the same after opening it again', () => {
  const first = epochs(open('a'));
  expect(first).toHaveLength(1);
  expect(first[0]?.epoch).toMatch(/^[\w-]{22}$/);
  expect(epochs(open('a'))).toEqual(first);
  expect(epochs(open('b'))[0]?.epoch).not.toBe(first[0]?.epoch);
});

test('a 2 MiB body comes back unchanged', () => {
  const db = open('a');
  const body = new Uint8Array(2 * 1024 * 1024);
  for (let i = 0; i < body.length; i++) body[i] = (i * 13) & 0xff;
  db.query('INSERT INTO records VALUES (?, ?, ?, ?, 1, 1, 0, 1, ?, NULL)').run(
    's',
    'net.example',
    new Uint8Array(16),
    new Uint8Array(16),
    body,
  );
  const row = db.query<{ body: Uint8Array }, []>('SELECT body FROM records').get();
  expect(Buffer.from(row?.body ?? []).equals(Buffer.from(body))).toBe(true);
});

test('the day of receipt is the only time a record has', () => {
  const columns = open('a')
    .query<{ name: string }, []>("SELECT name FROM pragma_table_info('records')")
    .all();
  expect(columns.map((c) => c.name)).toEqual([
    'space',
    'domain',
    'collection',
    'id',
    'rev',
    'seq',
    'deleted',
    'envelope',
    'body',
    'received_day',
  ]);
});

test('has the tables of the plan, all strict', () => {
  const tables = open('a')
    .query<{ name: string; strict: number }, []>(
      "SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  expect(tables.map((t) => t.name)).toEqual([
    'blobs',
    'envelopes',
    'meta',
    'records',
    'sequences',
    'uploads',
    'usage',
  ]);
  expect(tables.every((t) => t.strict === 1)).toBe(true);
});

test('counts what is stored, also what was there before anybody counted', () => {
  const usage = (db: Database) =>
    db
      .query<{ domain: string; bytes: number }, []>(
        'SELECT domain, bytes FROM usage ORDER BY domain',
      )
      .all();
  const db = open('a');
  db.run(`
    INSERT INTO records VALUES ('s', 'a', x'01', x'01', 1, 1, 0, 1, zeroblob(100), NULL);
    INSERT INTO records VALUES ('s', 'a', x'01', x'02', 1, 2, 0, 1, zeroblob(50), NULL);
    INSERT INTO envelopes (space, domain, label, body, rev) VALUES ('s', 'a', 'k', zeroblob(7), 1);
    INSERT INTO blobs (space, domain, id, size, sha256) VALUES ('s', 'b', x'01', 1000, x'');
    INSERT INTO uploads VALUES ('s', 'b', x'02', 2000, 0);
  `);
  const all = [
    { domain: 'a', bytes: 157 + 3 * 512 },
    { domain: 'b', bytes: 3000 + 2 * 4096 },
  ];
  expect(usage(db)).toEqual(all);

  // As the version before left it.
  const names = db.query<{ name: string }, []>(
    "SELECT name FROM sqlite_schema WHERE type = 'trigger'",
  );
  for (const { name } of names.all()) db.run(`DROP TRIGGER ${name}`);
  db.run(`
    DROP TABLE usage;
    CREATE TABLE usage (space TEXT, domain TEXT, bytes INTEGER, records INTEGER) STRICT;
    ALTER TABLE sequences DROP COLUMN epoch;
    PRAGMA user_version = 3;
  `);
  const again = open('a');
  expect(usage(again)).toEqual(all);

  again.run("UPDATE records SET body = zeroblob(10) WHERE id = x'01'");
  again.run("DELETE FROM records WHERE id = x'02'");
  again.run('DELETE FROM uploads');
  expect(usage(again)).toEqual([
    { domain: 'a', bytes: 17 + 2 * 512 },
    { domain: 'b', bytes: 1000 + 4096 },
  ]);
});

// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openControl } from './control.ts';

let root: string;
let dir: string;
let db: Database;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hestia-control-'));
  dir = join(root, 'data');
  db = openControl(dir);
});
afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

test('the data folder is for its owner only', () => {
  expect(statSync(dir).mode & 0o777).toBe(0o700);
});

test('commits are durable, in WAL mode, with foreign keys', () => {
  expect(db.query('PRAGMA synchronous').get()).toEqual({ synchronous: 2 });
  expect(db.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
  expect(db.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
});

test('has the tables of the plan, all strict', () => {
  const tables = db
    .query<{ name: string; strict: number }, []>(
      "SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  expect(tables.map((t) => t.name)).toEqual([
    'audit_log',
    'clients',
    'codes',
    'grants',
    'homes',
    'invitations',
    'organisations',
    'proxy_targets',
    'refresh_tokens',
    'sessions',
    'settings',
    'spaces',
    'users',
  ]);
  expect(tables.every((t) => t.strict === 1)).toBe(true);
});

test.each([
  ['DELETE FROM clients WHERE approved_at IS NULL AND created_at <= 1', 'clients_pending'],
  ['SELECT 1 FROM refresh_tokens WHERE grant_id = 1', 'refresh_tokens_grant'],
])('%s uses the index %s', (sql, index) => {
  const plan = db.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all();
  expect(plan.map(({ detail }) => detail).join()).toMatch(new RegExp(`USING .*INDEX ${index} `));
});

test('a user needs an organisation that exists', () => {
  expect(() =>
    db.run(
      "INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) VALUES ('u', 'nobody', 'chris', 'r', 'admin', 'active', 0)",
    ),
  ).toThrow('FOREIGN KEY');
});

test('opening again keeps what is there', () => {
  db.run("INSERT INTO organisations VALUES ('o', 'Synthetic', 'active', 0)");
  db.close();
  db = openControl(dir);
  expect(db.query('SELECT id FROM organisations').all()).toEqual([{ id: 'o' }]);
});

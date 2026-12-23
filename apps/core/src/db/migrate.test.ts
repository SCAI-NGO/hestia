// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, newId, openDatabase } from './migrate.ts';

let db: Database;
let dir: string;
beforeEach(() => {
  db = new Database(':memory:');
  dir = mkdtempSync(join(tmpdir(), 'hestia-migrate-'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('runs each step once, in order', () => {
  const steps = ['CREATE TABLE a (x INTEGER) STRICT', 'INSERT INTO a VALUES (1)'];
  migrate(db, steps);
  migrate(db, steps);
  expect(db.query('SELECT count(*) AS n FROM a').get()).toEqual({ n: 1 });
});

test('a later step runs on a database that has the earlier ones', () => {
  migrate(db, ['CREATE TABLE a (x INTEGER) STRICT']);
  migrate(db, ['CREATE TABLE a (x INTEGER) STRICT', 'INSERT INTO a VALUES (1)']);
  expect(db.query('SELECT count(*) AS n FROM a').get()).toEqual({ n: 1 });
});

test('a failing step changes nothing', () => {
  expect(() => migrate(db, ['CREATE TABLE b (x INTEGER) STRICT', 'nonsense'])).toThrow();
  expect(db.query("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeNull();
  expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 0 });
});

// A step holds several statements; an error after the first must not pass in silence.
test('a failing statement later in a step changes nothing', () => {
  expect(() => migrate(db, ['CREATE TABLE b (x INTEGER) STRICT; nonsense'])).toThrow();
  expect(db.query("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeNull();
});

test('refuses a database from a newer version', () => {
  db.run('PRAGMA user_version = 99');
  expect(() => migrate(db, [])).toThrow('newer');
});

// Otherwise two processes could both read the old version and both run the steps.
test('reads the version only while holding the write lock', () => {
  const file = join(dir, 'a.sqlite');
  const [one, two] = [new Database(file), new Database(file)];
  one.run('BEGIN IMMEDIATE');
  expect(() => migrate(two, [])).toThrow('locked');
  one.run('ROLLBACK');
  migrate(two, []);
  one.close();
  two.close();
});

test('a database waits for another process instead of failing at once', () => {
  const opened = openDatabase(dir, 'a.sqlite', []);
  expect(opened.query('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 });
  opened.close();
});

test('an ID is 128 random bits in base64url', () => {
  expect(newId()).toMatch(/^[\w-]{22}$/);
  expect(newId()).not.toBe(newId());
});

// Not even root may change a process's folder there, so it stands for a folder of somebody else's.
test.skipIf(process.platform !== 'linux')('says whose the data folder must be', () => {
  expect(() => openDatabase('/proc/self', 'a.sqlite', [])).toThrow(
    '/proc/self must belong to the user',
  );
});

// A volume may exist already, with whatever permissions its maker chose.
test('closes a folder that others could read', () => {
  chmodSync(dir, 0o755);
  openDatabase(dir, 'a.sqlite', []).close();
  expect(statSync(dir).mode & 0o777).toBe(0o700);
});

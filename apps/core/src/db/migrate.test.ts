// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { beforeEach, expect, test } from 'bun:test';
import { migrate, newId } from './migrate.ts';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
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

test('an ID is 128 random bits in base64url', () => {
  expect(newId()).toMatch(/^[\w-]{22}$/);
  expect(newId()).not.toBe(newId());
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TenantPool } from './pool.ts';

let dir: string;
let pool: TenantPool;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hestia-pool-'));
  pool = new TenantPool(dir, 2);
});
afterEach(() => {
  pool.close();
  rmSync(dir, { recursive: true, force: true });
});

test('commits are durable', () =>
  pool.use('o1', (db) => expect(db.query('PRAGMA synchronous').get()).toEqual({ synchronous: 2 })));

test('organisations have files of their own', () => {
  pool.use('o1', () => {});
  pool.use('o2', () => {});
  expect(existsSync(`${dir}/orgs/o1/data.sqlite`)).toBe(true);
  expect(existsSync(`${dir}/orgs/o2/data.sqlite`)).toBe(true);
  expect(statSync(`${dir}/orgs/o1`).mode & 0o777).toBe(0o700);
});

test('closes the longest unused database over the limit, and opens it again', () => {
  const first = pool.use('o1', (db) => db);
  const second = pool.use('o2', (db) => db);
  pool.use('o1', () => {});
  pool.use('o3', () => {});
  expect(pool.openCount).toBe(2);
  expect(() => second.query('SELECT 1').get()).toThrow();
  expect(pool.use('o1', (db) => db)).toBe(first);
  expect(pool.use('o2', (db) => db.query('SELECT count(*) AS n FROM meta').get())).toEqual({
    n: 1,
  });
  expect(pool.openCount).toBe(2);
});

test('never closes a database in use, however deep the nesting', () => {
  pool.use('o1', (outer) => {
    pool.use('o2', () =>
      pool.use('o3', () => {
        pool.use('o1', () => {});
        expect(pool.openCount).toBe(3);
      }),
    );
    expect(outer.query('SELECT count(*) AS n FROM meta').get()).toEqual({ n: 1 });
  });
  expect(pool.openCount).toBe(2);
});

test('a failing use releases the database', () => {
  expect(() =>
    pool.use('o1', () => {
      throw new Error('synthetic');
    }),
  ).toThrow('synthetic');
  pool.use('o2', () => {});
  const last = pool.use('o3', (db) => db);
  expect(pool.openCount).toBe(2);
  expect(last.query('SELECT 1 AS n').get()).toEqual({ n: 1 });
});

test('refuses a callback that goes on after it returned', () => {
  // @ts-expect-error the type refuses it too
  expect(() => pool.use('o1', async () => 1)).toThrow('synchronous');
  // @ts-expect-error also where only one way out is a promise
  expect(() => pool.use('o1', (db) => (db ? Promise.resolve(1) : 1))).toThrow('synchronous');
  pool.use('o2', () => {});
  pool.use('o3', () => {});
  expect(pool.openCount).toBe(2);
});

test('closing closes everything', () => {
  const db = pool.use('o1', (open) => open);
  pool.close();
  expect(pool.openCount).toBe(0);
  expect(() => db.query('SELECT 1').get()).toThrow();
});

describe('an ID that is no ID never becomes a path', () => {
  test.each(['../control', '', '.', 'a/b', 'a\n', 'x'.repeat(65)])('%j', (id) => {
    expect(() => pool.use(id, () => 1)).toThrow('organisation ID');
    expect(existsSync(`${dir}/orgs`)).toBe(false);
  });
});

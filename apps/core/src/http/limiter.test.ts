// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, expect, test } from 'bun:test';
import { Limiter } from './limiter.ts';

let time: number;
beforeEach(() => {
  time = 0;
});

test('allows so many in any minute, each key for itself', () => {
  const limiter = new Limiter(() => time);
  expect(limiter.allow('a', 2)).toBe(true);
  time = 30_000;
  expect(limiter.allow('a', 2)).toBe(true);
  expect(limiter.allow('a', 2)).toBe(false);
  expect(limiter.allow('b', 2)).toBe(true);
  time = 60_000;
  expect(limiter.allow('a', 2)).toBe(true);
  expect(limiter.allow('a', 2)).toBe(false);
});

test('refused attempts do not make the wait longer', () => {
  const limiter = new Limiter(() => time);
  limiter.allow('a', 1);
  time = 59_999;
  expect(limiter.allow('a', 1)).toBe(false);
  time = 60_000;
  expect(limiter.allow('a', 1)).toBe(true);
});

test('forgets keys after a minute, and never holds more than its size', () => {
  const limiter = new Limiter(() => time, 3);
  for (const key of ['a', 'b', 'c', 'd']) limiter.allow(key, 1);
  expect(limiter.size).toBe(3);
  time = 60_000;
  limiter.allow('e', 1);
  expect(limiter.size).toBe(1);
});

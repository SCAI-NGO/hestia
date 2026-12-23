// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, expect, test } from 'bun:test';
import { Limiter, networkOf } from './limiter.ts';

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

test('forgets keys after a minute', () => {
  const limiter = new Limiter(() => time);
  for (const key of ['a', 'b', 'c']) limiter.allow(key, 1);
  expect(limiter.size).toBe(3);
  time = 60_000;
  limiter.allow('d', 1);
  expect(limiter.size).toBe(1);
});

test('when full, refuses new keys rather than forget the ones it holds', () => {
  const limiter = new Limiter(() => time, 3);
  expect(limiter.allow('blocked', 1)).toBe(true);
  expect(limiter.allow('b', 2)).toBe(true);
  for (let i = 0; i < 10; i++) limiter.allow(`flood${i}`, 1);
  expect(limiter.size).toBe(3);
  expect(limiter.allow('new', 1)).toBe(false);
  expect(limiter.allow('blocked', 1)).toBe(false);
  expect(limiter.allow('b', 2)).toBe(true);
  time = 60_000;
  expect(limiter.allow('new', 1)).toBe(true);
});

test.each([
  ['192.0.2.1', '192.0.2.1'],
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['::FFFF:c000:0201', '192.0.2.1'],
  ['0:0:0:0:0:ffff:192.0.2.1', '192.0.2.1'],
  ['2001:db8:0:1::1', '2001:db8:0:1::/64'],
  ['2001:0DB8:0000:0001:ffff:ffff:ffff:ffff', '2001:db8:0:1::/64'],
  ['2001:db8:0:2::1', '2001:db8:0:2::/64'],
  ['::1', '0:0:0:0::/64'],
  ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ['unknown', 'unknown'],
])('%s counts as %s', (address, network) => expect(networkOf(address)).toBe(network));

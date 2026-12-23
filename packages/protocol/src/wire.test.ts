// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'bun:test';
import * as v from 'valibot';
import { WriteItem } from './wire.ts';

const id = 'A'.repeat(22);
const accepts = (changes: Record<string, unknown>) =>
  v.is(WriteItem, {
    collection: id,
    id,
    base: 0,
    rev: 1,
    deleted: false,
    envelope: 1,
    body: '',
    ...changes,
  });

test('every length of bytes has exactly one spelling in base64url', () => {
  for (const length of [0, 1, 2, 3, 4, 5, 1000]) {
    const text = Buffer.alloc(length, 0xff).toString('base64url');
    expect(accepts({ body: text })).toBe(true);
  }
  // Every two- and three-character text, against what decoding and encoding it again gives.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (const start of ['A', 'A_'])
    for (const last of alphabet) {
      const text = start + last;
      const again = Buffer.from(text, 'base64url').toString('base64url');
      expect(accepts({ body: text })).toBe(text === again);
    }
});

test.each(['A', 'AAAAA', 'AA==', 'AAA=', 'AA+A', 'AA/A', 'AA A', 'AAAA\n', 'ÄAAA'])(
  'is no base64url: %j',
  (body) => expect(accepts({ body })).toBe(false),
);

test('numbers are whole and within their limits', () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(accepts({ base: max - 1, rev: max, envelope: 65535 })).toBe(true);
  for (const wrong of [-1, 0.5, '1', null, max + 1]) {
    expect(accepts({ base: wrong })).toBe(false);
    expect(accepts({ rev: wrong })).toBe(false);
    expect(accepts({ envelope: wrong })).toBe(false);
  }
  expect(accepts({ rev: 0 })).toBe(false);
  expect(accepts({ envelope: 65536 })).toBe(false);
});

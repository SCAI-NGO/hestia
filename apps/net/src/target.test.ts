// SPDX-License-Identifier: AGPL-3.0-only

// Begun as Chatsundere's tests (apps/proxy-service/tests/target.test.ts at 3c9a55b).
import { describe, expect, test } from 'bun:test';
import { parseOrigin, parseTarget } from './target.ts';

const originOf = (raw: string) => parseTarget(raw)?.origin;

test('an address with everything in it', () => {
  const target = parseTarget('https://api.example.com/v1/chat?x=1');
  expect(target?.origin).toBe('https://api.example.com');
  expect(target?.url.href).toBe('https://api.example.com/v1/chat?x=1');
});

test('a port counts, unless it is the usual one', () => {
  expect(originOf('https://example.com:8443')).toBe('https://example.com:8443');
  expect(originOf('https://example.com:443')).toBe('https://example.com');
});

test('one spelling for one place, so that nobody approves one and gets another', () => {
  expect(originOf('https://API.Example.com')).toBe('https://api.example.com');
  expect(originOf('https://bücher.example')).toBe('https://xn--bcher-kva.example');
  expect(originOf('https://example.com.')).toBe('https://example.com');
  // The rules for addresses see what these really are.
  expect(originOf('https://2130706433')).toBe('https://127.0.0.1');
  expect(originOf('https://0x7f.1')).toBe('https://127.0.0.1');
  expect(originOf('https://0177.0.0.1')).toBe('https://127.0.0.1');
});

test('what comes after # stays with the app', () => {
  expect(parseTarget('https://example.com/a#b')?.url.href).toBe('https://example.com/a');
});

describe('refused', () => {
  test.each([
    ['plain http', 'http://api.example.com'],
    ['another protocol', 'ftp://api.example.com'],
    ['a socket', 'wss://api.example.com'],
    ['a file', 'file:///etc/passwd'],
    ['a name and a password', 'https://user:pass@api.example.com'],
    ['a name alone', 'https://user@api.example.com'],
    ['a path only', '/v1/chat'],
    ['nothing', ''],
    ['no address', 'not-a-url'],
  ])('%s', (_, raw) => expect(parseTarget(raw)).toBeNull());
});

test.each([
  ['https://api.example.com', 'https://api.example.com'],
  ['https://API.example.com./', 'https://api.example.com'],
  ['https://api.example.com:8443', 'https://api.example.com:8443'],
  ['https://1.1.1.1', 'https://1.1.1.1'],
  ['https://api.example.com/v1', null],
  ['https://api.example.com/?a', null],
  ['http://api.example.com', null],
  ['https://127.0.0.1', null],
  ['https://[::1]', null],
  ['*', null],
])('what may be asked for: %s', (raw, origin) => {
  expect(parseOrigin(raw)).toBe(origin);
});

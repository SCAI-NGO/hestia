// SPDX-License-Identifier: AGPL-3.0-only

// Begun as Chatsundere's tests (apps/proxy-service/tests/headers.test.ts at 3c9a55b).
import { describe, expect, test } from 'bun:test';
import { passBack, passOn } from './headers.ts';

describe('to the target', () => {
  const out = passOn([
    ['X-Hestia-Authorization', 'Bearer APP'],
    ['X-Hestia-Target', 'https://api.example.com'],
    ['Authorization', 'Bearer TARGET'],
    ['X-Api-Key', 'K'],
    ['Mcp-Session-Id', 'S'],
    ['Last-Event-Id', '42'],
    ['Mcp-Protocol-Version', '2025-06-18'],
    ['X-Title', 'custom'],
    ['Accept-Encoding', 'gzip, br'],
    ['Connection', 'keep-alive'],
    ['Host', 'hestia.example.com'],
    ['Content-Length', '12'],
    ['Origin', 'https://app.example.com'],
    ['Referer', 'https://app.example.com/'],
    ['Cookie', 'session=1'],
    ['Sec-Fetch-Mode', 'cors'],
    ['X-Forwarded-For', '203.0.113.7'],
    ['X-Real-Ip', '203.0.113.7'],
    ['Via', '2.0 Caddy'],
  ]);

  test.each([
    'x-hestia-authorization',
    'x-hestia-target',
    'connection',
    'host',
    'content-length',
    'origin',
    'referer',
    'cookie',
    'sec-fetch-mode',
    'x-forwarded-for',
    'x-real-ip',
    'via',
  ])('never %s', (name) => expect(out.get(name)).toBeNull());

  test('nothing compressed, as it is unpacked here anyway', () =>
    expect(out.get('Accept-Encoding')).toBe('identity'));
  test('the key for the target', () => expect(out.get('Authorization')).toBe('Bearer TARGET'));
  test.each(['x-api-key', 'mcp-session-id', 'last-event-id', 'mcp-protocol-version', 'x-title'])(
    '%s',
    (name) => expect(out.get(name)).not.toBeNull(),
  );
});

describe('back to the app', () => {
  const answer = {
    'Content-Type': 'text/event-stream',
    Location: 'https://api.example.com/v2',
    'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.example.com/m"',
    'Set-Cookie': 'sess=1',
    'Access-Control-Allow-Origin': '*',
    Connection: 'close',
    'Content-Length': '512',
    'Clear-Site-Data': '"*"',
    'Strict-Transport-Security': 'max-age=0',
    'Alt-Svc': 'h3=":443"',
    'X-Hestia-Status': '200',
  };
  const names = passBack(new Headers(answer)).map(([name]) => name.toLowerCase());

  test('what belongs to the answer, and nothing that would speak for Hestia to the browser', () =>
    expect(names.sort()).toEqual([
      'content-length',
      'content-type',
      'location',
      'www-authenticate',
    ]));

  // Bun's fetch has unpacked it, so its encoding and length describe what is no longer there.
  test('no length and encoding of what was compressed', () => {
    const packed = new Headers({ ...answer, 'Content-Encoding': 'gzip' });
    expect(passBack(packed).map(([name]) => name.toLowerCase())).not.toContain('content-length');
    expect(passBack(packed).map(([name]) => name.toLowerCase())).not.toContain('content-encoding');
  });
});

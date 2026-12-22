// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { TestServer } from './testing.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer({ HESTIA_VERSION: '1.2.3' });
});
afterEach(() => server.stop());

test('the health check answers with the running version', async () => {
  const response = await server.get('/healthz');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', version: '1.2.3' });
});

test('an unknown path is not found', async () => {
  const response = await server.get('/nothing-here');
  expect(response.status).toBe(404);
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe('not_found');
});

describe('whose attempts are counted', () => {
  const wrongSetup = { setupToken: 'wrong', username: 'chris', registrationRequest: 'AAAA' };
  const attempt = async (address?: string, forwarded?: string) => {
    const headers = forwarded === undefined ? {} : { 'X-Forwarded-For': forwarded };
    return (await server.post('/auth/setup/start', wrongSetup, headers, address)).status;
  };

  test('each address of a socket for itself, whatever a header says', async () => {
    for (let i = 0; i < 10; i++) await attempt('192.0.2.1', `198.51.100.${i}`);
    expect(await attempt('192.0.2.1', '198.51.100.99')).toBe(429);
    expect(await attempt('192.0.2.2')).toBe(403);
  });

  test('an IPv6 client has one limit for its whole /64', async () => {
    for (let i = 0; i < 10; i++) await attempt(`2001:db8:0:1::${i}`);
    expect(await attempt('2001:db8:0:1:ffff::1')).toBe(429);
    expect(await attempt('2001:db8:0:2::1')).toBe(403);
  });

  test('an IPv4 address written as IPv6 is the same client', async () => {
    for (let i = 0; i < 10; i++) await attempt('::ffff:192.0.2.1');
    expect(await attempt('192.0.2.1')).toBe(429);
    expect(await attempt('::ffff:c000:201')).toBe(429);
  });

  test('behind a proxy, the address the proxy itself added: the last', async () => {
    server.stop();
    server = new TestServer({ HESTIA_BEHIND_PROXY: 'true' });
    for (let i = 0; i < 10; i++) await attempt('10.0.0.1', `198.51.100.${i}, 192.0.2.1`);
    expect(await attempt('10.0.0.1', '198.51.100.99, 192.0.2.1')).toBe(429);
    expect(await attempt('10.0.0.1', '192.0.2.1, 192.0.2.2')).toBe(403);
  });
});

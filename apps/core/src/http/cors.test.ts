// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { appOrigin, metadata, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

const open = [
  '/.well-known/hestia',
  '/.well-known/oauth-authorization-server',
  '/oauth/jwks',
  '/oauth/register',
];
const guarded = ['/oauth/token', '/oauth/revoke', '/api/v1/records/batch'];
const own = [
  '/auth/apps',
  '/auth/state',
  '/auth/logout',
  '/oauth/request',
  '/oauth/approve',
  '/oauth/authorize',
];

const preflight = (path: string, Origin = appOrigin) =>
  server.request(path, {
    method: 'OPTIONS',
    headers: {
      Origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
const corsHeaders = (response: Response) =>
  [...response.headers.keys()].filter((name) => name.startsWith('access-control-'));

test('CORS: discovery and registration for all; tokens and API only for approved origins', async () => {
  const cookie = await signedIn(server);
  const app = await TestApp.register(server);
  for (const path of open) {
    const response = await preflight(path, 'https://anyone.example');
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  }
  // Registered is not approved.
  for (const path of guarded) expect(corsHeaders(await preflight(path))).toEqual([]);

  // Approval opens them, before the first token.
  const code = await app.code(cookie);
  for (const path of guarded) {
    const response = await preflight(path);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    expect(response.headers.get('Vary')).toContain('Origin');
    for (const other of ['https://evil.example', 'http://notes.example', 'null']) {
      const refused = await preflight(path, other);
      expect(corsHeaders(refused)).toEqual([]);
      expect(refused.headers.get('Vary')).toContain('Origin');
    }
  }
  const exchanged = await app.exchange(code);
  expect(exchanged.headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);

  // Still open after its access has ended, or the browser would hide from the app that it has (docs/adr/0017).
  server.control.run('UPDATE grants SET revoked_at = 1');
  for (const path of guarded) {
    expect((await preflight(path)).headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);
  }
  const ended = await app.exchange(code);
  expect(ended.status).toBe(400);
  expect(ended.headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);
});

test('an app can read errors too, and why its token was refused', async () => {
  const cookie = await signedIn(server);
  const app = await TestApp.register(server);
  await app.code(cookie);
  for (const response of [
    await app.exchange('wrong'),
    await server.post('/api/v1/nothing', {}, { Origin: appOrigin }),
  ]) {
    expect(response.ok).toBe(false);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain('WWW-Authenticate');
  }
  const refused = await server.post('/oauth/register', metadata({ scope: 'x' }), {
    Origin: appOrigin,
  });
  expect(refused.status).toBe(400);
  expect(refused.headers.get('Access-Control-Allow-Origin')).toBe('*');
});

test("Hestia's own endpoints are open to no other origin", async () => {
  const cookie = await signedIn(server);
  await (await TestApp.register(server)).code(cookie);
  for (const path of own) {
    expect(corsHeaders(await preflight(path))).toEqual([]);
    const response = await server.get(path, { Origin: appOrigin, Cookie: cookie });
    expect(corsHeaders(response)).toEqual([]);
  }
});

test('CORS never allows credentials', async () => {
  const cookie = await signedIn(server);
  await (await TestApp.register(server)).code(cookie);
  for (const path of [...open, ...guarded, ...own]) {
    const answers = [await preflight(path), await server.get(path, { Origin: appOrigin })];
    for (const { headers } of answers) {
      expect(headers.has('Access-Control-Allow-Credentials')).toBe(false);
    }
  }
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { OAuthErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { TestServer } from '../testing.ts';
import { appOrigin, metadata, signedIn, TestApp } from './testing.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

const register = (changes: Record<string, unknown> = {}, Origin = appOrigin, address?: string) =>
  server.post('/oauth/register', metadata(changes), { Origin }, address);
const errorOf = async (response: Response) => v.parse(OAuthErrorBody, await response.json()).error;
const clients = () =>
  server.control
    .query<{ id: string; approved_at: number | null }, []>('SELECT id, approved_at FROM clients')
    .all();

async function refused(response: Response, error: string) {
  expect(response.status).toBe(400);
  expect(await errorOf(response)).toBe(error);
  expect(clients()).toEqual([]);
}

test('a registration answers with what was registered', async () => {
  const response = await register({ client_uri: 'https://ignored.example' });
  expect(response.status).toBe(201);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({
    client_id: expect.stringMatching(/^[\w-]{22}$/),
    client_id_issued_at: Math.floor(server.time / 1000),
    client_name: 'Notes',
    app_domain: 'example.notes',
    redirect_uris: ['https://notes.example/'],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'records',
  });
});

test('a registration has no rights and is gone after 15 minutes', async () => {
  const cookie = await signedIn(server);
  const app = await TestApp.register(server);
  expect(clients()).toEqual([{ id: app.clientId, approved_at: null }]);
  server.time += 15 * 60_000 - 1000;
  expect((await app.decide(cookie, false)).status).toBe(200);
  server.time += 1000;
  expect((await app.decide(cookie)).status).toBe(404);
  // The next registration clears it away.
  const next = await TestApp.register(server);
  expect(clients().map(({ id }) => id)).toEqual([next.clientId]);
});

test('an approved app stays', async () => {
  const cookie = await signedIn(server);
  const app = await TestApp.register(server);
  await app.code(cookie);
  server.time += 24 * 3_600_000;
  await register();
  expect(clients()).toHaveLength(2);
  expect((await app.decide(cookie)).status).toBe(200);
});

test('refuses a redirect address of another origin than the caller', async () => {
  for (const origin of ['https://evil.example', 'http://notes.example', 'null', '']) {
    await refused(await register({}, origin), 'invalid_redirect_uri');
  }
});

test('without an origin, outside a browser, an app may register', async () => {
  expect((await server.postWithoutOrigin('/oauth/register', metadata())).status).toBe(201);
});

test.each([
  'http://app.example/',
  'https://a.example/#x',
  'https://a.example/#',
  'javascript:1',
  'data:text/html,x',
  'https://user@a.example/',
  'https://user:pw@a.example/',
  'http://localhost.evil.example/',
  '/relative',
  '',
  `https://a.example/${'x'.repeat(2000)}`,
  // An answer of ours must not meet one that is there already.
  'https://a.example/?code=1',
  'https://a.example/?x=1&state=',
  'https://a.example/?error',
  'https://a.example/?error_description=x',
  'https://a.example/?%69ss=x',
  // What parsers read differently.
  'https:a.example/',
  'https:/a.example/',
  'https:///a.example/',
  'https:\\\\a.example/',
  'https://a.example\\@b.example/',
  ' https://a.example/',
  'https://a.example/a b',
  'https://a.example/a\nb',
  'https://a.example/\u007f',
  'https://ä.example/',
  'https://a.example/ä',
])('refuses the redirect address %p', async (uri) => {
  // From the address's own origin, so that nothing but the address itself can be the reason.
  const origin = URL.parse(uri)?.origin ?? appOrigin;
  await refused(await register({ redirect_uris: [uri] }, origin), 'invalid_redirect_uri');
});

test.each([
  'http://localhost:5173/',
  'http://127.0.0.1:5173/app',
  'https://a.example/x?y=1&codes=2',
])('accepts the redirect address %p', async (uri) => {
  const response = await register({ redirect_uris: [uri] }, new URL(uri).origin);
  expect(response.status).toBe(201);
});

test.each([[[]], [[`${appOrigin}/`, `${appOrigin}/b`]], [undefined], ['https://notes.example/']])(
  'needs exactly one redirect address, not %p',
  async (redirect_uris) => refused(await register({ redirect_uris }), 'invalid_redirect_uri'),
);

test.each(['notes', 'net..x', 'NET.Example', 'a.b/../c', '', 'a.b\n', `a.${'b'.repeat(99)}`])(
  'refuses the app domain %p',
  async (app_domain) => refused(await register({ app_domain }), 'invalid_client_metadata'),
);

test.each(['', '   ', 'x'.repeat(61), 'No\ntes', 'No\u0000tes', 'No\u202etes', 7, undefined])(
  'refuses the app name %j',
  async (client_name) => refused(await register({ client_name }), 'invalid_client_metadata'),
);

test.each([
  '\u200b',
  '\u200d\ufe0f',
  '\u00ad \u2060',
  '\u3164',
  '\u115f\uffa0',
  '\u2800\u2800',
  '\u3000\u00a0\u3000',
  '\u{e0041}',
  '\u0301',
])('an app name nobody can see is refused: %j', async (client_name) =>
  refused(await register({ client_name }), 'invalid_client_metadata'),
);

test.each(['👩‍💻', 'می‌خواهم', '-', 'é', '\u200bNotes'])(
  'accepts the app name %j',
  async (client_name) => expect((await register({ client_name })).status).toBe(201),
);

test('an app name may have 60 characters of any script', async () =>
  expect((await register({ client_name: '📝'.repeat(60) })).status).toBe(201));

test.each([
  { scope: 'proxy' },
  { scope: 'records proxy' },
  { scope: 'everything' },
  { scope: '' },
  { token_endpoint_auth_method: 'client_secret_basic' },
  { grant_types: ['implicit'] },
  { grant_types: ['refresh_token'] },
  { response_types: ['token'] },
])('refuses %j', async (changes) => refused(await register(changes), 'invalid_client_metadata'));

test('what is not JSON is refused', async () =>
  refused(
    await server.postRaw('/oauth/register', '{', { Origin: appOrigin }),
    'invalid_client_metadata',
  ));

test('ten registrations a minute for each address', async () => {
  for (let i = 0; i < 10; i++) {
    expect((await register({}, appOrigin, '192.0.2.1')).status).toBe(201);
  }
  const response = await register({}, appOrigin, '192.0.2.1');
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('60');
  expect(await errorOf(response)).toBe('temporarily_unavailable');
  expect((await register({}, appOrigin, '192.0.2.2')).status).toBe(201);
  server.time += 60_000;
  expect((await register({}, appOrigin, '192.0.2.1')).status).toBe(201);
});

test('at most 10,000 registrations wait for approval', async () => {
  const cookie = await signedIn(server);
  const app = await TestApp.register(server);
  const fill = server.control.query(
    `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9999)
     INSERT INTO clients (id, name, domain, origin, redirect_uri, scopes, created_at)
     SELECT 'n' || i, 'N', 'a.b', 'https://a.example', 'https://a.example/', 'records', ? FROM n`,
  );
  fill.run(server.time / 1000);
  const refusedOne = await register();
  expect(refusedOne.status).toBe(429);
  expect(refusedOne.headers.get('Retry-After')).toBe('60');
  expect(await errorOf(refusedOne)).toBe('temporarily_unavailable');
  expect(clients()).toHaveLength(10_000);
  // An approved app no longer waits, so there is room for one.
  expect((await app.decide(cookie)).status).toBe(200);
  expect((await register()).status).toBe(201);
  expect((await register()).status).toBe(429);
  server.time += 15 * 60_000;
  expect((await register()).status).toBe(201);
  expect(clients()).toHaveLength(2);
});

test('a registration has at most 16 KiB', async () => {
  const response = await register({ more: 'x'.repeat(16 * 1024) });
  expect(response.status).toBe(413);
  expect(await errorOf(response)).toBe('invalid_request');
});

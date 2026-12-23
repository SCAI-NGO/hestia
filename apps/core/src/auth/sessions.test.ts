// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cookieFrom, origin, TestServer } from '../testing.ts';
import { readSession } from './sessions.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());
const read = (cookie: string) =>
  readSession(
    server.control,
    server.config,
    new Request(origin, { headers: { Cookie: cookie } }),
    () => server.time,
  );

test('the cookie is for this server and its pages only', async () => {
  const cookie = (await server.setUp()).headers.get('Set-Cookie') ?? '';
  expect(cookie).toMatch(/^__Host-hestia_session=[\w-]{43};/);
  const attributes = cookie.split('; ').slice(1).sort();
  expect(attributes).toEqual(['HttpOnly', 'Max-Age=2592000', 'Path=/', 'SameSite=Lax', 'Secure']);
});

test('on http, for trying it at home, the cookie is not Secure', async () => {
  server.stop();
  server = new TestServer({ HESTIA_PUBLIC_URL: 'http://localhost:8080' });
  const body = await server.prepareSetup();
  const response = await server.post('/auth/setup/finish', body);
  expect(response.headers.get('Set-Cookie')).not.toContain('Secure');
  expect(cookieFrom(response)).toMatch(/^hestia_session=/);
  expect(read(cookieFrom(response))).not.toBeNull();
});

test('is stored only as a hash', async () => {
  const token = cookieFrom(await server.setUp()).replace('__Host-hestia_session=', '');
  const rows = server.control
    .query<{ token_hash: Uint8Array }, []>('SELECT token_hash FROM sessions')
    .all();
  const hash = new Bun.CryptoHasher('sha256').update(token).digest('hex');
  expect(rows.map((row) => Buffer.from(row.token_hash).toString('hex'))).toEqual([hash]);
});

test('ends after 30 days, and the next sign-in clears it away', async () => {
  const cookie = cookieFrom(await server.setUp());
  server.time += 30 * 86_400_000 - 1000;
  expect(read(cookie)).not.toBeNull();
  server.time += 1000;
  expect(read(cookie)).toBeNull();
  await server.signIn();
  expect(server.control.query('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 1 });
});

test('a suspended user has no session and cannot sign in', async () => {
  const cookie = cookieFrom(await server.setUp());
  server.control.run("UPDATE users SET status = 'suspended'");
  expect(read(cookie)).toBeNull();
  expect((await server.signIn()).status).toBe(401);
});

test.each(['', '__Host-hestia_session=', '__Host-hestia_session=unknown', 'other=1'])(
  '%j is no session',
  (cookie) => expect(read(cookie)).toBeNull(),
);

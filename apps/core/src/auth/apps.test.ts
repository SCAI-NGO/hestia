// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ConnectedApps } from 'hestia-protocol';
import * as v from 'valibot';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { cookieFrom, TestServer } from '../testing.ts';
import { createSession, sessionCookie } from './sessions.ts';

const otherOrigin = 'https://other.example';
const notes = { origin: appOrigin, domain: 'example.notes' };

let server: TestServer;
let cookie: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
});
afterEach(() => server.stop());

const list = async (withCookie = cookie) => {
  const answer = await server.get('/auth/apps', { Cookie: withCookie });
  return v.parse(ConnectedApps, await answer.json()).apps;
};
const end = (app: object, headers: Record<string, string> = {}) =>
  server.post('/auth/apps/end', app, { Cookie: cookie, ...headers });
const use = (token: string) =>
  server.get('/api/v1/records/changes?since=0', { Authorization: `Bearer ${token}` });

test('lists each app once, however many devices it is on', async () => {
  const first = Math.floor(server.time / 1000);
  await (await TestApp.register(server)).connect(cookie);
  server.time += 60_000;
  await (await TestApp.register(server)).connect(cookie);
  await (await TestApp.register(server, otherOrigin, 'example.other')).connect(cookie);
  expect(await list()).toEqual([
    { appName: 'Notes', ...notes, since: first, connections: 2 },
    {
      appName: 'Notes',
      origin: otherOrigin,
      domain: 'example.other',
      since: first + 60,
      connections: 1,
    },
  ]);
});

test('an approval the app never picked up is no connection', async () => {
  await (await TestApp.register(server)).code(cookie);
  expect(await list()).toEqual([]);
});

test('a removed app gets nothing more, on no device, and hears of nothing', async () => {
  const app = await TestApp.register(server);
  const [one, two] = [
    await app.connect(cookie),
    await (await TestApp.register(server)).connect(cookie),
  ];
  const other = await TestApp.register(server, otherOrigin, 'example.other');
  const { access_token: kept } = await other.connect(cookie);
  // Approved, but not picked up yet: it must not come in afterwards.
  const late = await TestApp.register(server);
  const code = await late.code(cookie);
  const line = await server.get('/api/v1/events', { Authorization: `Bearer ${one.access_token}` });
  const reader = (line.body as ReadableStream<Uint8Array>).getReader();
  await reader.read();

  expect((await end(notes)).status).toBe(204);
  for (const { access_token } of [one, two]) expect((await use(access_token)).status).toBe(401);
  expect((await app.refresh(one.refresh_token)).status).toBe(400);
  expect((await late.exchange(code)).status).toBe(400);
  server.signals.tick();
  expect((await reader.read()).done).toBe(true);
  expect((await use(kept)).status).toBe(200);
  expect((await list()).map(({ origin }) => origin)).toEqual([otherOrigin]);

  // Whoever wants it back lets it in again.
  const again = await (await TestApp.register(server)).connect(cookie);
  expect((await use(again.access_token)).status).toBe(200);
});

test('a removed app cannot be let in again from a browser that is still signed in elsewhere', async () => {
  const elsewhere = cookieFrom(await server.signIn());
  await (await TestApp.register(server)).connect(elsewhere);
  expect((await end(notes)).status).toBe(204);
  const app = await TestApp.register(server);
  expect((await app.decide(elsewhere, true, {}, [])).status).toBe(401);
  // Who has removed it stays signed in.
  expect(await list()).toEqual([]);
});

test('nobody sees or ends the apps of another person', async () => {
  const { access_token } = await (await TestApp.register(server)).connect(cookie);
  server.control.run(`
    INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) SELECT 'other', org_id, 'other', opaque_record, 'member', 'active', 0 FROM users;
    INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other';
  `);
  const session = createSession(server.control, 'other', () => server.time);
  const other = `${sessionCookie(server.config)}=${session}`;
  expect(await list(other)).toEqual([]);
  expect((await end(notes, { Cookie: other })).status).toBe(204);
  expect((await use(access_token)).status).toBe(200);
  expect(await list()).toHaveLength(1);
});

test('both need the session, and removing needs our own page', async () => {
  expect((await server.get('/auth/apps')).status).toBe(401);
  expect((await end(notes, { Cookie: '' })).status).toBe(401);
  expect((await end(notes, { Origin: appOrigin })).status).toBe(403);
  expect((await end({ origin: appOrigin })).status).toBe(400);
});

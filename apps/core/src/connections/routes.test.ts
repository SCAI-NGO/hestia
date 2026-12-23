// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createSession, sessionCookie } from '../auth/sessions.ts';
import { signedIn, TestApp } from '../oauth/testing.ts';
import { cookieFrom, TestServer } from '../testing.ts';

let server: TestServer;
let cookie: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
});
afterEach(() => server.stop());

const connect = async (origin?: string, domain?: string) => {
  const app = await TestApp.register(server, origin, domain);
  return { app, ...(await app.connect(cookie)) };
};
const ask = async (token: string, path = '/records/changes?since=0', method = 'GET') =>
  (
    await server.request(`/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    })
  ).status;

test('ends every other access to the same data, at once and for good', async () => {
  const kept = await connect();
  const lost = await connect();
  const elsewhere = await connect('https://other.example', 'example.notes');
  const another = await connect('https://other.example', 'example.other');
  expect(await ask(lost.access_token)).toBe(200);
  expect(await ask(kept.access_token, '/connections/end-others', 'POST')).toBe(204);

  expect(await ask(lost.access_token)).toBe(401);
  expect(await ask(elsewhere.access_token)).toBe(401);
  expect((await lost.app.refresh(lost.refresh_token)).status).toBe(400);
  expect(await ask(kept.access_token)).toBe(200);
  expect(await ask(another.access_token)).toBe(200);
  // And there is a way back, with the password.
  cookie = cookieFrom(await server.signIn());
  expect(await ask((await connect()).access_token)).toBe(200);
});

test('an access that has ended ends no others', async () => {
  const [kept, lost] = [await connect(), await connect()];
  await ask(kept.access_token, '/connections/end-others', 'POST');
  expect(await ask(lost.access_token, '/connections/end-others', 'POST')).toBe(401);
  expect(await ask(kept.access_token)).toBe(200);
});

// Hestia's own cookie lies on the lost device beside the app's tokens. With it alone, whoever has the device would let the
// app in again on the approval page, without any password.
test('the lost device cannot let itself in again: Hestia asks everywhere for the password', async () => {
  const kept = await connect();
  const lost = await TestApp.register(server);
  const [here, onLostDevice] = [cookie, cookieFrom(await server.signIn())];
  await lost.connect(onLostDevice);
  // Allowed, but not picked up yet.
  const late = await TestApp.register(server);
  const code = await late.code(onLostDevice);
  expect(await ask(kept.access_token, '/connections/end-others', 'POST')).toBe(204);

  expect((await lost.decide(onLostDevice, true, {}, [])).status).toBe(401);
  expect((await late.exchange(code)).status).toBe(400);
  // The server cannot tell which browser the app asks from, so none is left out.
  expect((await lost.decide(here, true, {}, [])).status).toBe(401);
  // The person has the password.
  const again = cookieFrom(await server.signIn());
  expect(await ask((await lost.connect(again)).access_token)).toBe(200);
});

test('nobody else is signed out of Hestia', async () => {
  const kept = await connect();
  server.control.run(`
    INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) SELECT 'other', org_id, 'other', opaque_record, 'member', 'active', 0 FROM users;
    INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other';
  `);
  const session = createSession(server.control, 'other', () => server.time);
  const other = `${sessionCookie(server.config)}=${session}`;
  await ask(kept.access_token, '/connections/end-others', 'POST');
  expect((await server.get('/auth/apps', { Cookie: other })).status).toBe(200);
});

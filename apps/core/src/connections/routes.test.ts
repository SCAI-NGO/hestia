// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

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
  // And there is a way back.
  expect(await ask((await connect()).access_token)).toBe(200);
});

test('an access that has ended ends no others', async () => {
  const [kept, lost] = [await connect(), await connect()];
  await ask(kept.access_token, '/connections/end-others', 'POST');
  expect(await ask(lost.access_token, '/connections/end-others', 'POST')).toBe(401);
  expect(await ask(kept.access_token)).toBe(200);
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signedIn, TestApp, tokensOf } from '../oauth/testing.ts';
import { cookieFrom, TestServer } from '../testing.ts';
import { tidy } from './tidy.ts';

let server: TestServer;
let app: TestApp;
let token: string;
let refreshToken: string;
beforeEach(async () => {
  server = new TestServer();
  app = await TestApp.register(server);
  const tokens = await app.connect(await signedIn(server));
  token = tokens.access_token;
  refreshToken = tokens.refresh_token;
});
afterEach(() => server.stop());

const send = async (method: string, path: string, body?: unknown) => {
  const answer = await server.request(`/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  expect(answer.status).toBeLessThan(300);
};
const id = (n: number) => Buffer.alloc(16, n).toString('base64url');
const write = (n: number, base: number, content: Uint8Array, deleted = false) =>
  send('POST', '/records/batch', {
    items: [
      {
        collection: id(1),
        id: id(n),
        base,
        rev: base + 1,
        deleted,
        envelope: 1,
        body: Buffer.from(content).toString('base64url'),
      },
    ],
  });
/** Whether the bytes are in any file of the server, in use or not. */
const onDisk = (content: Uint8Array) =>
  readdirSync(server.dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    // Some of it: a long one is spread over several pages.
    .some((file) => readFileSync(join(file.parentPath, file.name)).includes(content.slice(0, 64)));

test('what was deleted, replaced or has run out leaves the disk, not only the list', async () => {
  const [kept, deleted, replaced, long, code, recovery] = Array.from({ length: 6 }, (_, n) =>
    randomBytes(n === 3 ? 100_000 : 500),
  ) as [Buffer, Buffer, Buffer, Buffer, Buffer, Buffer];
  const envelope = (body: Buffer, base = 0, more = {}) => ({
    base,
    body: body.toString('base64url'),
    ...more,
  });
  await write(1, 0, kept);
  await write(2, 0, deleted);
  await write(3, 0, replaced);
  await write(4, 0, long);
  await send('PUT', '/envelopes/recovery', envelope(recovery));
  await send('PUT', '/envelopes/device', envelope(code, 0, { expiresIn: 600 }));
  for (const content of [kept, deleted, replaced, long, code, recovery]) {
    expect(onDisk(content)).toBe(true);
  }
  await write(2, 1, randomBytes(20), true);
  await write(3, 1, randomBytes(500));
  await write(4, 1, randomBytes(20), true);
  await send('DELETE', '/envelopes/recovery');
  server.time += 601_000;

  tidy(server.control, server.tenants, () => server.time);
  expect([deleted, replaced, long, recovery, code].map(onDisk)).toEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
  expect(onDisk(kept)).toBe(true);
});

test('a home whose code nobody has used is forgotten', async () => {
  await server.post(
    '/auth/homes',
    { name: 'attic' },
    { Cookie: cookieFrom(await server.signIn()) },
  );
  const homes = () => server.control.query('SELECT name FROM homes').all();
  tidy(server.control, server.tenants, () => server.time);
  expect(homes()).toEqual([{ name: 'attic' }]);
  server.time += 601_000;
  tidy(server.control, server.tenants, () => server.time);
  expect(homes()).toEqual([]);
});

test('an access nobody has used for half a year ends, one in use goes on', async () => {
  const day = 24 * 60 * 60_000;
  const run = () => tidy(server.control, server.tenants, () => server.time);
  const forgotten = await TestApp.register(server);
  const { refresh_token: old } = await forgotten.connect(cookieFrom(await server.signIn()));
  server.time += 100 * day;
  ({ refresh_token: refreshToken } = await tokensOf(await app.refresh(refreshToken)));
  run();
  server.time += 79 * day;
  run();
  // One day before its end: still good.
  const { refresh_token: used } = await tokensOf(await forgotten.refresh(old));
  server.time += 179 * day;
  run();
  // Last used 258 days ago, and 179.
  expect((await app.refresh(refreshToken)).status).toBe(400);
  expect((await forgotten.refresh(used)).status).toBe(200);
});

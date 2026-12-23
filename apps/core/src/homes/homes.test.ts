// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  Discovery,
  EnrolResponse,
  ErrorBody,
  Homes,
  LinkAccess,
  NewHomeResponse,
  readEnrolmentCode,
} from 'hestia-protocol';
import * as v from 'valibot';
import { createSession, sessionCookie } from '../auth/sessions.ts';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { origin, TestServer } from '../testing.ts';

let server: TestServer;
let Cookie: string;
beforeEach(async () => {
  server = new TestServer();
  Cookie = await signedIn(server);
});
afterEach(() => server.stop());

const add = (name = 'diimitra', as = Cookie) =>
  server.post('/auth/homes', { name }, { Cookie: as });
const secretOf = async (response: Response) =>
  readEnrolmentCode(v.parse(NewHomeResponse, await response.json()).code)?.secret ?? '';
const enrol = async (secret: string) => server.post('/link/enrol', { secret });
const enrolled = async (name?: string) =>
  v.parse(EnrolResponse, await (await enrol(await secretOf(await add(name)))).json());
const list = async (as = Cookie) =>
  v.parse(Homes, await (await server.get('/auth/homes', { Cookie: as })).json()).homes;
const ask = (credential: string) =>
  server.get('/link/home', { Authorization: `Bearer ${credential}` });
const code = async (response: Response) => v.parse(ErrorBody, await response.json()).error.code;

test('a home is added on the page and then fetches its credential, once', async () => {
  const made = v.parse(NewHomeResponse, await (await add(' diimitra ')).json());
  const enrolment = readEnrolmentCode(made.code);
  expect(enrolment?.server).toBe(origin);
  expect(await list()).toEqual([{ id: made.id, name: 'diimitra', online: false, enrolled: false }]);

  const answer = v.parse(EnrolResponse, await (await enrol(enrolment?.secret ?? '')).json());
  expect(answer).toMatchObject({ id: made.id, name: 'diimitra' });
  expect(Buffer.from(answer.credential, 'base64url')).toHaveLength(32);
  expect(await list()).toMatchObject([{ enrolled: true, online: false }]);
  expect(await code(await enrol(enrolment?.secret ?? ''))).toBe('code_gone');
});

test('the code is good for ten minutes, and what nobody set up goes away', async () => {
  const secret = await secretOf(await add());
  server.time += 600_000;
  expect((await enrol(secret)).status).toBe(410);
  expect(await list()).toEqual([]);
});

test('there are five at most', async () => {
  for (let n = 0; n < 5; n++) expect((await add(`home ${n}`)).status).toBe(200);
  expect(await code(await add())).toBe('too_many_homes');
  server.time += 600_000;
  expect((await add()).status).toBe(200);
});

test('only hashes of the secrets are kept', async () => {
  const waiting = await secretOf(await add('waiting'));
  const { credential } = await enrolled();
  const rows = JSON.stringify(
    server.control
      .query<Record<string, unknown>, []>('SELECT * FROM homes')
      .all()
      .map((row) =>
        Object.values(row).map((x) =>
          x instanceof Uint8Array ? Buffer.from(x).toString('base64url') : x,
        ),
      ),
  );
  expect(rows).not.toContain(waiting);
  expect(rows).not.toContain(credential);
});

test('a home is online while the relay asks about it', async () => {
  const { id, credential } = await enrolled();
  expect(await (await ask(credential)).json()).toEqual({ id });
  server.time += 44_000;
  expect(await list()).toMatchObject([{ online: true }]);
  server.time += 1000;
  expect(await list()).toMatchObject([{ online: false }]);
});

test('a removed home, and one of a suspended person, is refused', async () => {
  const [one, two] = [await enrolled('one'), await enrolled('two')];
  await server.post('/auth/homes/end', { id: one.id }, { Cookie });
  expect((await ask(one.credential)).status).toBe(401);
  expect((await ask(two.credential)).status).toBe(200);
  server.control.run("UPDATE users SET status = 'suspended'");
  expect((await ask(two.credential)).status).toBe(401);
});

test('nobody sees or removes the homes of another person', async () => {
  const { id } = await enrolled();
  server.control.run(
    "INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) SELECT 'other', org_id, 'other', opaque_record, 'member', 'active', 0 FROM users",
  );
  server.control.run(
    "INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other'",
  );
  const session = createSession(server.control, 'other', () => server.time);
  const theirs = `${sessionCookie(server.config)}=${session}`;
  expect(await list(theirs)).toEqual([]);
  await server.post('/auth/homes/end', { id }, { Cookie: theirs });
  expect(await list()).toHaveLength(1);
});

test('without signing in there is nothing to see or add', async () => {
  expect((await server.get('/auth/homes')).status).toBe(401);
  expect((await server.post('/auth/homes', { name: 'x' })).status).toBe(401);
  expect((await server.postWithoutOrigin('/auth/homes', { name: 'x' })).status).toBe(403);
});

test('guessing codes is slowed down', async () => {
  for (let n = 0; n < 10; n++) expect((await enrol('guess')).status).toBe(410);
  expect((await enrol('guess')).status).toBe(429);
});

test('an app with the right for it learns the homes that are set up, and nothing more', async () => {
  const { id, credential } = await enrolled();
  await add('waiting');
  await ask(credential);
  const app = await TestApp.register(server, appOrigin, 'example.notes', 'link');
  const { access_token } = await app.connect(Cookie);
  const homes = (token: string) =>
    server.get('/api/v1/link/homes', { Authorization: `Bearer ${token}` });
  expect(v.parse(LinkAccess, await (await homes(access_token)).json())).toEqual({
    origin: appOrigin,
    expiresAt: Math.floor(server.time / 1000) + 600,
    homes: [{ id, name: 'diimitra', online: true }],
  });

  const without = await TestApp.register(server, appOrigin, 'example.notes', 'records');
  expect((await homes((await without.connect(Cookie)).access_token)).status).toBe(403);
});

test('switched off, there is nothing of it', async () => {
  const off = new TestServer({ HESTIA_HOME_LINK: 'off' });
  try {
    expect((await off.post('/link/enrol', { secret: 'x' })).status).toBe(404);
    const discovery = v.parse(Discovery, await (await off.get('/.well-known/hestia')).json());
    expect(discovery.features).not.toContain('link');
  } finally {
    off.stop();
  }
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Discovery, ErrorBody, ProxyAccess, TargetAnswer, Targets } from 'hestia-protocol';
import * as v from 'valibot';
import { createSession, sessionCookie } from '../auth/sessions.ts';
import { tidy } from '../db/tidy.ts';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

const api = 'https://api.example.com';
const day = 86_400_000;

let server: TestServer;
let Cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  Cookie = await signedIn(server);
  token = await connect();
});
afterEach(() => server.stop());

async function connect(origin = appOrigin, domain = 'example.notes', scope = 'proxy') {
  const app = await TestApp.register(server, origin, domain, scope);
  return (await app.connect(Cookie)).access_token;
}
const as = (with_ = token) => ({ Authorization: `Bearer ${with_}`, Origin: appOrigin });
const ask = (origin: string, with_ = token) =>
  server.post('/api/v1/proxy/targets', { origin }, as(with_));
const askFor = async (origin: string, with_ = token) =>
  v.parse(TargetAnswer, await (await ask(origin, with_)).json()).status;
const access = async (with_ = token) =>
  v.parse(ProxyAccess, await (await server.get('/api/v1/proxy/targets', as(with_))).json());
const list = async (cookie = Cookie) =>
  v.parse(Targets, await (await server.get('/auth/targets', { Cookie: cookie })).json());
const approve = (origin: string, domain = 'example.notes', cookie = Cookie) =>
  server.post('/auth/targets/approve', { domain, origin }, { Cookie: cookie });
const end = (origin: string, domain = 'example.notes', cookie = Cookie) =>
  server.post('/auth/targets/end', { domain, origin }, { Cookie: cookie });
const code = async (response: Response) => v.parse(ErrorBody, await response.json()).error.code;

test('an app asks, the person approves, and until then it is only waiting', async () => {
  expect(await askFor(api)).toBe('waiting');
  expect(await access()).toEqual({
    grant: expect.any(String),
    origin: appOrigin,
    expiresAt: Math.floor(server.time / 1000) + 600,
    any: false,
    targets: [{ origin: api, approved: false }],
  });
  expect(await list()).toEqual({
    apps: [
      {
        domain: 'example.notes',
        origins: [appOrigin],
        any: false,
        targets: [{ origin: api, approved: false }],
      },
    ],
    hasHome: false,
  });

  expect((await approve(api)).status).toBe(204);
  expect((await access()).targets).toEqual([{ origin: api, approved: true }]);
  // Asking again changes nothing.
  expect(await askFor(api)).toBe('approved');
  expect(await askFor(`${api}/`)).toBe('approved');
});

test('one that is refused or removed is gone', async () => {
  await ask(api);
  expect((await end(api)).status).toBe(204);
  expect((await access()).targets).toEqual([]);
  await ask(api);
  await approve(api);
  await end(api);
  expect((await access()).targets).toEqual([]);
});

test('nobody approves what no app has asked for, or what has changed in the meantime', async () => {
  expect(await code(await approve(api))).toBe('not_asked');
  await ask(api);
  await end(api);
  expect(await code(await approve(api))).toBe('not_asked');
});

describe('cannot be asked for', () => {
  test.each([
    'http://api.example.com',
    'https://api.example.com/v1',
    'https://api.example.com/?x=1',
    'https://user:pass@api.example.com',
    'https://192.168.1.1',
    'https://[::1]',
    'https://2130706433',
    '*',
    '',
  ])('%s', async (origin) => {
    expect(await code(await ask(origin))).toBe('bad_target');
    expect((await access()).targets).toEqual([]);
  });
});

test('twenty wait at most, for each app by itself', async () => {
  for (let n = 0; n < 20; n++) expect(await askFor(`https://${n}.example.com`)).toBe('waiting');
  expect(await code(await ask(api))).toBe('too_many_waiting');
  // One of them again is not one more.
  expect(await askFor('https://3.example.com')).toBe('waiting');
  const other = await connect('https://other.example', 'example.other');
  expect(await askFor(api, other)).toBe('waiting');
  await approve('https://3.example.com');
  expect(await askFor(api)).toBe('waiting');
});

test('what nobody answers for a week is forgotten, what was approved is not', async () => {
  await ask(api);
  await ask('https://waiting.example.com');
  await approve(api);
  server.time += 7 * day;
  tidy(server.control, server.tenants, () => server.time);
  const { count } = server.control
    .query<{ count: number }, []>('SELECT count(*) AS count FROM proxy_targets')
    .get() ?? { count: 0 };
  expect(count).toBe(1);
});

test('any public address: only the person can turn it on, and off again', async () => {
  expect((await approve('*')).status).toBe(204);
  expect(await access()).toMatchObject({ any: true, targets: [] });
  expect((await list()).apps).toMatchObject([{ any: true, targets: [] }]);
  expect(await askFor(api)).toBe('approved');
  await end('*');
  expect(await access()).toMatchObject({ any: false, targets: [] });
  expect(await code(await approve('*', 'example.unknown'))).toBe('not_asked');
});

test('it holds for one app only', async () => {
  await ask(api);
  await approve(api);
  const other = await connect('https://other.example', 'example.other');
  expect((await access(other)).targets).toEqual([]);
  expect(await askFor(api, other)).toBe('waiting');
});

test('it goes with the app, and stays while another address of the same domain has access', async () => {
  await ask(api);
  await approve(api);
  await connect('https://second.example');
  const remove = (origin: string) =>
    server.post('/auth/apps/end', { origin, domain: 'example.notes' }, { Cookie });
  await remove(appOrigin);
  expect((await list()).apps).toMatchObject([{ origins: ['https://second.example'] }]);
  await remove('https://second.example');
  expect((await list()).apps).toEqual([]);
  expect((await access(await connect())).targets).toEqual([]);
});

test('nobody sees or changes what belongs to another person', async () => {
  await ask(api);
  server.control.run(
    "INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) SELECT 'other', org_id, 'other', opaque_record, 'member', 'active', 0 FROM users",
  );
  server.control.run(
    "INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other'",
  );
  const session = createSession(server.control, 'other', () => server.time);
  const theirs = `${sessionCookie(server.config)}=${session}`;
  expect((await list(theirs)).apps).toEqual([]);
  expect(await code(await approve(api, 'example.notes', theirs))).toBe('not_asked');
  expect(await code(await approve('*', 'example.notes', theirs))).toBe('not_asked');
  await end(api, 'example.notes', theirs);
  expect((await access()).targets).toEqual([{ origin: api, approved: false }]);
});

test('without signing in, or from another page, nothing can be approved', async () => {
  await ask(api);
  expect((await server.get('/auth/targets')).status).toBe(401);
  expect((await approve(api, 'example.notes', '')).status).toBe(401);
  expect((await server.postWithoutOrigin('/auth/targets/approve', {})).status).toBe(403);
});

test('an app without the right for it is refused', async () => {
  const without = await connect('https://plain.example', 'example.plain', 'records');
  expect((await server.get('/api/v1/proxy/targets', as(without))).status).toBe(403);
});

test('says whether there is a home link', async () => {
  await server.post('/auth/homes', { name: 'diimitra' }, { Cookie });
  // Not before the computer is there.
  expect((await list()).hasHome).toBe(false);
  server.control.run("UPDATE homes SET credential_hash = x'01'");
  expect((await list()).hasHome).toBe(true);
});

test('switched off, there is nothing of it', async () => {
  const features = async (of: TestServer) =>
    v.parse(Discovery, await (await of.get('/.well-known/hestia')).json()).features;
  expect(await features(server)).toContain('proxy');
  const off = new TestServer({ HESTIA_PROXY: 'off' });
  try {
    expect((await off.get('/auth/targets')).status).toBe(404);
    expect((await off.get('/api/v1/proxy/targets')).status).toBe(404);
    expect(await features(off)).not.toContain('proxy');
  } finally {
    off.stop();
  }
});

test('the proxy can tell one access from another, whatever token it comes with', async () => {
  const app = await TestApp.register(server, 'https://two.example', 'example.two', 'proxy');
  const first = await app.connect(Cookie);
  const next = (await (await app.refresh(first.refresh_token)).json()) as { access_token: string };
  const { grant } = await access(first.access_token);
  expect((await access(next.access_token)).grant).toBe(grant);
  expect((await access()).grant).not.toBe(grant);
});

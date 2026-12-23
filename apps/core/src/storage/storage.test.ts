// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join as path } from 'node:path';
import { client } from '@serenity-kit/opaque';
import {
  ChangesResponse,
  ErrorBody,
  keyStretching,
  ServerState,
  SetupStartResponse,
  Storage,
  Usage,
} from 'hestia-protocol';
import * as v from 'valibot';
import { signedIn, TestApp } from '../oauth/testing.ts';
import {
  act,
  confirm,
  idOf,
  invite,
  join,
  peopleFor,
  renew,
  startJoin,
} from '../people/testing.ts';
import { cookieFrom, TestServer } from '../testing.ts';

const id = (n: number) => Buffer.alloc(16, n).toString('base64url');
const newPassword = 'another synthetic password';

let server: TestServer;
let cookie: string;
let token: string;
const begin = async (env: Record<string, string> = {}) => {
  server?.stop();
  server = new TestServer({ HESTIA_GROUP: 'on', ...env });
  cookie = await signedIn(server);
  token = await access();
};
beforeEach(() => begin());
afterEach(() => server.stop());

const access = async (domain = 'example.notes', withCookie = cookie) => {
  const app = await TestApp.register(server, undefined, domain, 'records blobs');
  return (await app.connect(withCookie)).access_token;
};
const api = (method: string, route: string, body?: unknown, withToken = token) =>
  server.request(`/api/v1${route}`, {
    method,
    headers: { Authorization: `Bearer ${withToken}`, 'Upload-Offset': '0' },
    ...(body !== undefined && {
      body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
    }),
  });
const put = (n: number, size: number, base = 0, withToken = token) =>
  api(
    'POST',
    '/records/batch',
    {
      items: [
        {
          collection: id(1),
          id: id(n),
          base,
          rev: base + 1,
          deleted: size === 0,
          envelope: 1,
          body: randomBytes(size).toString('base64url'),
        },
      ],
    },
    withToken,
  );
const start = (n: number, size: number) => api('POST', '/blobs', { id: id(n), size });
async function upload(n: number, bytes: Uint8Array) {
  await start(n, bytes.length);
  await api('PATCH', `/blobs/${id(n)}`, bytes);
  const sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('base64url');
  return api('POST', `/blobs/${id(n)}/commit`, { sha256 });
}
const usage = async (withToken = token) =>
  v.parse(Usage, await (await api('GET', '/usage', undefined, withToken)).json());
const storage = async (withCookie = cookie) =>
  v.parse(Storage, await (await server.get('/auth/storage', { Cookie: withCookie })).json());
const changes = async (withToken = token) =>
  v.parse(
    ChangesResponse,
    await (await api('GET', '/records/changes?since=0', undefined, withToken)).json(),
  );
const post = (route: string, body: object, withCookie = cookie) =>
  server.post(`/auth/${route}`, body, { Cookie: withCookie });

async function refused(response: Response, status: number, code: string) {
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe(code);
  expect(response.status).toBe(status);
}

describe('a limit', () => {
  beforeEach(() => begin({ HESTIA_SPACE_LIMIT_BYTES: '20000' }));

  test('refuses what would go beyond it, and nothing of that is written', async () => {
    expect((await put(1, 10_000)).status).toBe(200);
    expect(await usage()).toEqual({ bytes: 10_512, left: 9488 });
    await refused(await put(2, 9000), 507, 'space_full');
    await refused(await put(1, 19_800, 1), 507, 'space_full');
    await refused(await start(3, 9000), 507, 'space_full');
    expect(await usage()).toEqual({ bytes: 10_512, left: 9488 });
    expect(await changes()).toMatchObject({ records: [{ id: id(1), rev: 1, seq: 1 }] });
    // The next one gets the next number, as if nothing had been tried.
    expect(await (await put(2, 100)).json()).toMatchObject({ results: [{ seq: 2 }] });
  });

  test('is for all apps of a person together, and says nothing of the others', async () => {
    const other = await access('example.other');
    await put(1, 10_000);
    expect(await usage(other)).toEqual({ bytes: 0, left: 9488 });
    await refused(await put(1, 10_000, 0, other), 507, 'space_full');
    const { secret } = await invite(server, cookie);
    const robin = cookieFrom(await join(server, secret, 'robin'));
    expect(await usage(await access('example.notes', robin))).toEqual({ bytes: 0, left: 20_000 });
  });

  test('lets reading, shrinking, deleting and keys through, however far beyond it', async () => {
    await put(1, 10_000);
    await upload(2, randomBytes(3000));
    server.control.run('UPDATE users SET limit_bytes = 1');
    expect(await usage()).toMatchObject({ left: 0 });
    expect((await changes()).records).toHaveLength(1);
    const key = { base: 0, body: id(9) };
    expect((await api('PUT', '/envelopes/key', key)).status).toBe(200);
    expect((await put(1, 9999, 1)).status).toBe(200);
    // A deletion is a write as well.
    expect((await put(1, 0, 2)).status).toBe(200);
    expect((await api('DELETE', `/blobs/${id(2)}`)).status).toBe(204);
    expect((await usage()).bytes).toBe(512 + 512 + 16);
  });

  test('counts an upload from its start, once, and no longer than it is there', async () => {
    expect((await start(1, 10_000)).status).toBe(200);
    expect((await start(1, 10_000)).status).toBe(200);
    expect((await usage()).bytes).toBe(14_096);
    await refused(await start(2, 5000), 507, 'space_full');
    await api('DELETE', `/blobs/${id(1)}`);
    expect((await usage()).bytes).toBe(0);
    expect((await upload(2, randomBytes(5000))).status).toBe(200);
    expect((await usage()).bytes).toBe(9096);
  });

  test('is set by an admin, for one person', async () => {
    const { secret } = await invite(server, cookie);
    const robin = cookieFrom(await join(server, secret, 'robin'));
    const robinId = await idOf(server, cookie, 'robin');
    expect((await act(server, cookie, 'limit', { id: robinId, bytes: 700 })).status).toBe(204);
    expect(await peopleFor(server, cookie)).toMatchObject({
      defaultLimit: 20_000,
      people: [{ limit: null }, { username: 'robin', limit: 700 }],
      log: [{ event: 'person.limited', actor: 'chris', subject: 'robin' }, {}, {}],
    });
    expect((await storage(robin)).limit).toBe(700);
    const theirs = await access('example.notes', robin);
    await refused(await put(1, 500, 0, theirs), 507, 'space_full');
    await act(server, cookie, 'limit', { id: robinId, bytes: null });
    expect((await put(1, 500, 0, theirs)).status).toBe(200);

    await refused(await act(server, robin, 'limit', { id: robinId, bytes: 1e9 }), 403, 'not_admin');
    await refused(
      await post('people/limit', { proof: 'x', id: robinId, bytes: 1 }),
      403,
      'not_confirmed',
    );
    await refused(await act(server, cookie, 'limit', { id: 'nobody', bytes: 1 }), 404, 'not_found');
    // Unlike everything else, also for oneself.
    const own = await idOf(server, cookie, 'chris');
    expect((await act(server, cookie, 'limit', { id: own, bytes: 5 })).status).toBe(204);
  });
});

test('without a limit there is none', async () => {
  await put(1, 100);
  expect(await usage()).toEqual({ bytes: 612, left: null });
});

test('a full disk takes nothing new, but goes on with everything else', async () => {
  await begin({ HESTIA_DISK_RESERVE_BYTES: '999999999999999' });
  await refused(await put(1, 100), 507, 'disk_full');
  await refused(await start(1, 100), 507, 'disk_full');
  expect((await api('PUT', '/envelopes/key', { base: 0, body: id(9) })).status).toBe(200);
  expect((await changes()).records).toEqual([]);
  expect((await server.signIn()).status).toBe(204);
});

describe('deleting what an app has stored', () => {
  const remove = async (domain: string, withCookie = cookie) =>
    post('storage/delete', { proof: await confirm(server, withCookie), domain }, withCookie);

  test('takes all of it, and nothing else', async () => {
    const other = await access('example.other');
    await put(1, 100, 0, other);
    await put(1, 100);
    await put(2, 100);
    await upload(3, randomBytes(50));
    await start(4, 50);
    await api('PUT', '/envelopes/vault', { base: 0, body: id(9) });
    expect(await storage()).toEqual({
      limit: null,
      apps: [
        { domain: 'example.notes', names: ['Notes'], bytes: 100 + 2 * 4096 + 200 + 16 + 3 * 512 },
        { domain: 'example.other', names: ['Notes'], bytes: 612 },
      ],
    });
    const [before, others] = [await changes(), await changes(other)];

    expect((await remove('example.notes')).status).toBe(204);
    expect((await storage()).apps).toMatchObject([{ domain: 'example.other' }]);
    expect((await api('GET', '/records/changes?since=0')).status).toBe(401);
    expect(await changes(other)).toEqual(others);
    const org = path(server.dir, 'orgs', readdirSync(path(server.dir, 'orgs'))[0] ?? '');
    for (const kind of ['blobs', 'uploads']) {
      const folders = existsSync(path(org, kind)) ? readdirSync(path(org, kind)) : [];
      expect(folders.flatMap((folder) => readdirSync(path(org, kind, folder)))).toEqual([]);
    }

    // Let in again, the app finds nothing, and its devices learn that they have to compare.
    token = await access();
    const after = await changes();
    expect(after.records).toEqual([]);
    expect(after.epoch).not.toBe(before.epoch);
    expect((await api('GET', '/envelopes/vault')).status).toBe(404);
    expect(await (await put(1, 5)).json()).toMatchObject({
      epoch: after.epoch,
      results: [{ status: 'ok', seq: 3 }],
    });
  });

  test('ends the other sign-ins, and needs the password', async () => {
    const elsewhere = cookieFrom(await server.signIn());
    await put(1, 100);
    await refused(
      await post('storage/delete', { proof: 'x', domain: 'example.notes' }),
      403,
      'not_confirmed',
    );
    expect((await changes()).records).toHaveLength(1);
    await remove('example.notes');
    expect((await server.get('/auth/storage', { Cookie: elsewhere })).status).toBe(401);
    expect((await server.get('/auth/storage', { Cookie: cookie })).status).toBe(200);
  });

  test('ends an upload on its way for good', async () => {
    const bytes = randomBytes(4 * 1024 * 1024);
    await start(1, bytes.length);
    await api('PATCH', `/blobs/${id(1)}`, bytes);
    const sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('base64url');
    const { orgId, spaceId } = server.control
      .query('SELECT org_id AS orgId, id AS spaceId FROM spaces')
      .get() as { orgId: string; spaceId: string };
    const scope = { orgId, space: spaceId, domain: 'example.notes' };
    // While the server reads the file, everything goes.
    const committing = server.blobs.commit(scope, id(1), sha256).catch((error) => error);
    server.blobs.deleteAll(orgId, spaceId, 'example.notes');
    expect(await committing).toBeInstanceOf(Error);
    expect(server.blobs.find(scope, id(1))).toBeNull();
  });
});

describe('the server', () => {
  test('tells an admin how it is, and nobody else', async () => {
    const ask = (withCookie: string) => server.get('/auth/server', { Cookie: withCookie });
    const state = async () => v.parse(ServerState, await (await ask(cookie)).json());
    expect(await state()).toMatchObject({ reserveBytes: 0, lastBackup: null });
    expect((await state()).freeBytes).toBeGreaterThan(0);
    server.control.query("INSERT INTO settings VALUES ('last_backup', ?)").run(Buffer.from('1234'));
    expect((await state()).lastBackup).toBe(1234);
    const { secret } = await invite(server, cookie);
    const robin = cookieFrom(await join(server, secret, 'robin'));
    await refused(await ask(robin), 403, 'not_admin');
    await refused(await ask(''), 401, 'not_signed_in');
  });
});

describe('a new password', () => {
  async function prepare(withCookie = cookie) {
    const { registrationRequest, clientRegistrationState } = client.startRegistration({
      password: newPassword,
    });
    const started = await post('password/start', { registrationRequest }, withCookie);
    const { flowId, registrationResponse } = v.parse(SetupStartResponse, await started.json());
    const { registrationRecord } = client.finishRegistration({
      keyStretching,
      password: newPassword,
      clientRegistrationState,
      registrationResponse,
    });
    return { flowId, registrationRecord };
  }

  test('replaces the old one, ends other sign-ins and leaves the apps', async () => {
    const elsewhere = cookieFrom(await server.signIn());
    const begun = await server.prepareSignIn();
    const body = { proof: await confirm(server, cookie), ...(await prepare()) };
    expect((await post('password/finish', body)).status).toBe(204);
    expect((await server.get('/auth/storage', { Cookie: cookie })).status).toBe(200);
    expect((await server.get('/auth/storage', { Cookie: elsewhere })).status).toBe(401);
    // Also one that was half way in.
    expect((await server.post('/auth/login/finish', begun)).status).toBe(401);
    expect((await server.signIn()).status).toBe(401);
    expect((await server.signIn('chris', newPassword)).status).toBe(204);
    expect((await put(1, 10)).status).toBe(200);
  });

  test('needs the old one, and cannot be set for somebody else', async () => {
    await refused(
      await post('password/finish', { proof: 'x', ...(await prepare()) }),
      403,
      'not_confirmed',
    );
    const { secret } = await invite(server, cookie);
    const robin = cookieFrom(await join(server, secret, 'robin'));
    const theirs = { proof: await confirm(server, robin), ...(await prepare()) };
    expect((await post('password/finish', theirs, robin)).status).toBe(410);
    const broken = { proof: await confirm(server, cookie), ...(await prepare()) };
    expect((await post('password/finish', { ...broken, registrationRecord: 'AAAA' })).status).toBe(
      400,
    );
    expect((await server.signIn()).status).toBe(204);
  });

  test('voids a link for a forgotten one', async () => {
    const { secret } = await invite(server, cookie);
    const robin = cookieFrom(await join(server, secret, 'robin'));
    const link = await renew(server, cookie, await idOf(server, cookie, 'robin'));
    const body = { proof: await confirm(server, robin), ...(await prepare(robin)) };
    expect((await post('password/finish', body, robin)).status).toBe(204);
    await refused(await startJoin(server, link.secret, '').answer, 410, 'invitation_gone');
  });
});

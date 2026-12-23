// SPDX-License-Identifier: AGPL-3.0-only

// The cases of an invitation carry over those of Chatsundere's
// apps/auth-service/tests/integration/join-invitation.test.ts (commit 0fab153), without its wrapped keys.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join as path } from 'node:path';
import { AuthState, Discovery, ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { tidy } from '../db/tidy.ts';
import { signedIn, TestApp } from '../oauth/testing.ts';
import { cookieFrom, origin, password, TestServer } from '../testing.ts';
import { deleteRemoved } from './removal.ts';
import {
  act,
  change,
  confirm,
  idOf,
  invite,
  join,
  peopleFor,
  prepareConfirm,
  prepareJoin,
  renew,
  startJoin,
} from './testing.ts';

const newPassword = 'another synthetic password';
const day = 24 * 60 * 60_000;
const id = (n: number) => Buffer.alloc(16, n).toString('base64url');

let server: TestServer;
let admin: string;
beforeEach(async () => {
  server = new TestServer({ HESTIA_GROUP: 'on' });
  admin = await signedIn(server);
});
afterEach(() => server.stop());

const codeOf = async (response: Response) => v.parse(ErrorBody, await response.json()).error.code;
const refused = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  expect(await codeOf(response)).toBe(code);
};
const stateFor = async (cookie: string) =>
  v.parse(AuthState, await (await server.get('/auth/state', { Cookie: cookie })).json());
const count = (table: string) =>
  server.control.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n;

/** A member, or another admin, who has joined. */
async function person(username = 'robin', role: 'member' | 'admin' = 'member') {
  const { secret } = await invite(server, admin, { role });
  const cookie = cookieFrom(await join(server, secret, username));
  return { cookie, id: await idOf(server, admin, username) };
}
/** An app of this person, with a token for everything. */
async function appOf(cookie: string) {
  const app = await TestApp.register(server, undefined, undefined, 'records blobs proxy link');
  return { app, ...(await app.connect(cookie)) };
}
const api = (token: string, method: string, route: string, body?: unknown) =>
  server.request(`/api/v1${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Upload-Offset': '0',
    },
    ...(body !== undefined && {
      body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
    }),
  });
/** Sends the headers at once and the body only when told to. */
function postSlowly(route: string, body: object, headers: Record<string, string>) {
  const text = JSON.stringify(body);
  let finish = () => {};
  const answer = server.request(route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': `${text.length}`,
      Origin: origin,
      ...headers,
    },
    body: new ReadableStream({
      start(controller) {
        finish = () => {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        };
      },
    }),
  });
  return { answer, finish: () => finish() };
}
const batch = (n: number, body = 'AAAA', base = 0) => ({
  items: [{ collection: id(1), id: id(n), base, rev: base + 1, deleted: false, envelope: 1, body }],
});

describe('an invitation', () => {
  test('makes a member with a space of their own in the same organisation', async () => {
    const { link, secret, expiresAt } = await invite(server, admin);
    expect(link).toBe(`${origin}/join#${secret}`);
    expect(expiresAt).toBe(server.time / 1000 + 7 * 24 * 60 * 60);

    const response = await join(server, secret, ' Robin ');
    expect(response.status).toBe(204);
    const state = await stateFor(cookieFrom(response));
    expect(state).toMatchObject({ signedIn: true, username: 'robin' });
    expect(state.managesPeople).toBeUndefined();
    expect(count('organisations')).toBe(1);
    expect(
      server.control.query('SELECT DISTINCT org_id, count(DISTINCT id) AS n FROM spaces').all(),
    ).toMatchObject([{ n: 2 }]);
    expect((await server.signIn('robin')).status).toBe(204);
  });

  test('works once', async () => {
    const { secret } = await invite(server, admin);
    await join(server, secret, 'robin');
    await refused(await startJoin(server, secret, 'kim').answer, 410, 'invitation_gone');
  });

  test('of two people with one link at the same moment, one gets in', async () => {
    const { secret } = await invite(server, admin);
    const bodies = [
      await prepareJoin(server, secret, 'robin'),
      await prepareJoin(server, secret, 'kim'),
    ];
    const answers = await Promise.all(bodies.map((b) => server.post('/auth/join/finish', b)));
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 410]);
    expect(count('users')).toBe(2);
  });

  test('of two links and one username, the second keeps its link', async () => {
    const [one, two] = [await invite(server, admin), await invite(server, admin)];
    const bodies = [
      await prepareJoin(server, one.secret, 'robin'),
      await prepareJoin(server, two.secret, 'robin'),
    ];
    const answers = await Promise.all(bodies.map((b) => server.post('/auth/join/finish', b)));
    expect(answers.map(({ status }) => status)).toEqual([204, 409]);
    expect((await join(server, two.secret, 'kim')).status).toBe(204);
  });

  test('gives the same answer when it has expired, was withdrawn or is made up', async () => {
    const expired = await invite(server, admin, { days: 1 });
    server.time += day;
    const withdrawn = await invite(server, admin);
    const open = (await peopleFor(server, admin)).invitations;
    expect(open).toHaveLength(1);
    const listed = open.find(({ expiresAt }) => expiresAt === withdrawn.expiresAt);
    const answer = await server.post(
      '/auth/people/withdraw',
      { id: listed?.id },
      { Cookie: admin },
    );
    expect(answer.status).toBe(204);

    const answers = [];
    for (const secret of [
      expired.secret,
      withdrawn.secret,
      randomBytes(32).toString('base64url'),
    ]) {
      const look = await server.post('/auth/join/look', { secret });
      expect(look.status).toBe(410);
      answers.push(await look.text());
      expect((await startJoin(server, secret, 'robin').answer).status).toBe(410);
    }
    expect(new Set(answers).size).toBe(1);
    expect(count('users')).toBe(1);
  });

  test('that ends between the start and the finish lets nobody in', async () => {
    const { secret } = await invite(server, admin);
    const body = await prepareJoin(server, secret, 'robin');
    server.control.run('DELETE FROM invitations');
    await refused(await server.post('/auth/join/finish', body), 410, 'invitation_gone');
  });

  test('may suggest a username, which the person can change', async () => {
    const { secret } = await invite(server, admin, { username: 'Robin' });
    const look = await server.post('/auth/join/look', { secret });
    expect(await look.json()).toEqual({ renews: false, username: 'robin' });
    expect((await join(server, secret, 'kim')).status).toBe(204);
  });

  test('is refused for a username that is taken', async () => {
    const body = { role: 'member', days: 7, username: 'Chris' };
    await refused(await act(server, admin, 'invite', body), 409, 'username_taken');
    const { secret } = await invite(server, admin);
    await refused(await startJoin(server, secret, 'chris').answer, 409, 'username_taken');
  });

  test('cannot last for any time but those offered', async () => {
    const body = { role: 'member', days: 365 };
    expect((await act(server, admin, 'invite', body)).status).toBe(400);
  });

  test('leaves only a hash of its secret in the data folder', async () => {
    const { secret } = await invite(server, admin);
    const [row] = server.control
      .query<{ secret_hash: Uint8Array }, []>('SELECT secret_hash FROM invitations')
      .all();
    expect(row?.secret_hash).toEqual(
      new Uint8Array(new Bun.CryptoHasher('sha256').update(secret).digest()),
    );
    expect(JSON.stringify(await peopleFor(server, admin))).not.toContain(secret);
  });

  test('refuses a record nobody could sign in with, and stays good', async () => {
    const { secret } = await invite(server, admin);
    const { flowId } = await prepareJoin(server, secret, 'robin');
    const registrationRecord = Buffer.alloc(192).toString('base64url');
    const answer = await server.post('/auth/join/finish', { flowId, registrationRecord });
    expect(answer.status).toBe(400);
    expect((await join(server, secret, 'robin')).status).toBe(204);
  });

  test('of an admin who must go goes along', async () => {
    const kim = await person('kim', 'admin');
    for (const what of ['suspend', 'remove', 'make_member'] as const) {
      // Anew each time, since suspending ends the sign-in.
      const { secret } = await invite(server, cookieFrom(await server.signIn('kim')));
      expect((await change(server, admin, kim.id, what)).status).toBe(204);
      expect((await server.post('/auth/join/look', { secret })).status).toBe(410);
      const back = what === 'make_member' ? 'make_admin' : 'reinstate';
      expect((await change(server, admin, kim.id, back)).status).toBe(204);
    }
  });

  test('signs out whoever used this browser before', async () => {
    const { secret } = await invite(server, admin);
    const body = await prepareJoin(server, secret, 'robin');
    await server.post('/auth/join/finish', body, { Cookie: admin });
    expect((await stateFor(admin)).signedIn).toBe(false);
  });
});

describe('only admins', () => {
  const requests: [string, object][] = [
    ['invite', { role: 'admin', days: 30 }],
    ['withdraw', { id: 'any' }],
    ['change', { id: 'any', change: 'make_admin' }],
    ['link', { id: 'any' }],
  ];

  test('see and change people', async () => {
    const robin = await person();
    const answer = await server.get('/auth/people', { Cookie: robin.cookie });
    await refused(answer, 403, 'not_admin');
    for (const [route, body] of requests) {
      await refused(await act(server, robin.cookie, route, body), 403, 'not_admin');
    }
  });

  test('and nobody without a sign-in, or from another page', async () => {
    expect((await server.get('/auth/people')).status).toBe(401);
    for (const [route, body] of requests) {
      const whole = { proof: 'any', ...body };
      expect((await server.post(`/auth/people/${route}`, whole)).status).toBe(401);
      const headers = { Cookie: admin, Origin: 'https://evil.example' };
      expect((await server.post(`/auth/people/${route}`, whole, headers)).status).toBe(403);
    }
  });

  test('of the same organisation', async () => {
    server.control.run(`
      INSERT INTO organisations VALUES ('other', 'other', 'active', 0);
      INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at)
        SELECT 'other', 'other', 'other', opaque_record, 'member', 'active', 0 FROM users;
      INSERT INTO spaces VALUES ('other', 'other', 'other');
      INSERT INTO invitations VALUES ('theirs', 'other', x'00', 'x', 'member', NULL, NULL, 0, 9999999999);
    `);
    const { people, invitations } = await peopleFor(server, admin);
    expect(people.map(({ username }) => username)).toEqual(['chris']);
    expect(invitations).toEqual([]);
    await refused(await change(server, admin, 'other', 'remove'), 404, 'not_found');
    await refused(await act(server, admin, 'link', { id: 'other' }), 404, 'not_found');
    await server.post('/auth/people/withdraw', { id: 'theirs' }, { Cookie: admin });
    expect(count('invitations')).toBe(1);
  });

  test('and only with their password, typed for this one thing', async () => {
    const robin = await person();
    const suspend = (proof: string, cookie = admin) =>
      server.post(
        '/auth/people/change',
        { proof, id: robin.id, change: 'suspend' },
        { Cookie: cookie },
      );
    await refused(await suspend('made up'), 403, 'not_confirmed');

    const late = await confirm(server, admin);
    server.time += 60_000;
    await refused(await suspend(late), 403, 'not_confirmed');

    const theirs = await confirm(server, robin.cookie);
    await refused(await suspend(theirs), 403, 'not_confirmed');

    const once = await confirm(server, admin);
    expect((await suspend(once)).status).toBe(204);
    await refused(await suspend(once), 403, 'not_confirmed');
  });

  test('a wrong password confirms nothing, nor does somebody else’s sign-in', async () => {
    const robin = await person();
    const wrong = await prepareConfirm(server, admin, 'wrong');
    const post = (body: object, cookie: string) =>
      server.post('/auth/confirm/finish', body, { Cookie: cookie });
    await refused(await post(wrong, admin), 403, 'password_wrong');
    const right = await prepareConfirm(server, robin.cookie);
    await refused(await post(right, admin), 410, 'flow_gone');
  });

  test('ten passwords a minute, from wherever', async () => {
    for (let n = 0; n < 10; n++) await prepareConfirm(server, admin, 'wrong');
    const answer = await server.post(
      '/auth/confirm/start',
      { startLoginRequest: 'AAAA' },
      { Cookie: admin },
      '198.51.100.7',
    );
    expect(answer.status).toBe(429);
  });
});

describe('there is always an admin', () => {
  test('since nobody changes their own account', async () => {
    const id = await idOf(server, admin, 'chris');
    for (const what of ['suspend', 'remove', 'make_member'] as const) {
      await refused(await change(server, admin, id, what), 409, 'yourself');
    }
    await refused(await act(server, admin, 'link', { id }), 409, 'yourself');
  });

  test.each(['suspend', 'remove', 'make_member'] as const)(
    'also if two do it to each other at once: %s',
    async (what) => {
      const kim = await person('kim', 'admin');
      const chris = await idOf(server, admin, 'chris');
      const bodies = [
        { cookie: admin, body: { proof: await confirm(server, admin), id: kim.id, change: what } },
        {
          cookie: kim.cookie,
          body: { proof: await confirm(server, kim.cookie), id: chris, change: what },
        },
      ];
      const answers = await Promise.all(
        bodies.map(({ cookie, body }) =>
          server.post('/auth/people/change', body, { Cookie: cookie }),
        ),
      );
      expect(answers.filter(({ status }) => status === 204)).toHaveLength(1);
      expect(
        server.control
          .query("SELECT 1 FROM users WHERE role = 'admin' AND status = 'active'")
          .all(),
      ).toHaveLength(1);
    },
  );
});

describe('suspending', () => {
  test('ends everything at once, and reinstating brings back the data, not the accesses', async () => {
    const robin = await person();
    const { app, access_token, refresh_token } = await appOf(robin.cookie);
    await api(access_token, 'POST', '/records/batch', batch(1));
    const line = await api(access_token, 'GET', '/events');
    const reader = line.body?.getReader();
    await reader?.read();

    expect((await change(server, admin, robin.id, 'suspend')).status).toBe(204);
    server.signals.tick();
    expect((await reader?.read())?.done).toBe(true);
    expect((await api(access_token, 'GET', '/records/changes?since=0')).status).toBe(401);
    expect((await app.refresh(refresh_token)).status).toBe(400);
    expect((await stateFor(robin.cookie)).signedIn).toBe(false);
    await refused(await server.signIn('robin'), 401, 'login_failed');

    expect((await change(server, admin, robin.id, 'reinstate')).status).toBe(204);
    // Whoever kept them through the suspension may be who it was about.
    expect((await app.refresh(refresh_token)).status).toBe(400);
    expect((await stateFor(robin.cookie)).signedIn).toBe(false);
    const { access_token: again } = await appOf(cookieFrom(await server.signIn('robin')));
    expect(await (await api(again, 'GET', '/records/changes?since=0')).text()).toContain(id(1));
  });

  test.each(['suspend', 'remove'] as const)(
    'also ends what began before and takes until after: %s',
    async (what) => {
      const robin = await person();
      const { access_token } = await appOf(robin.cookie);
      const headers = { Cookie: robin.cookie };
      const target = { domain: 'example.notes', origin: '*' };
      const slow = [
        postSlowly('/api/v1/records/batch', batch(1), { Authorization: `Bearer ${access_token}` }),
        postSlowly('/auth/homes', { name: 'attic' }, headers),
        postSlowly('/auth/targets/approve', target, headers),
      ];
      await Bun.sleep(5);
      await change(server, admin, robin.id, what);
      for (const { finish } of slow) finish();
      const answers = await Promise.all(slow.map(({ answer }) => answer));
      const status = what === 'suspend' ? 401 : 403;
      expect(answers.map((answer) => answer.status)).toEqual([status, status, status]);
      expect([count('homes'), count('proxy_targets')]).toEqual([0, 0]);
      const shown = (await peopleFor(server, admin)).people.find(({ id }) => id === robin.id);
      expect(shown?.bytes).toBe(0);
    },
  );

  test('does not touch the others', async () => {
    const [robin, kim] = [await person('robin'), await person('kim')];
    const { access_token } = await appOf(kim.cookie);
    await change(server, admin, robin.id, 'suspend');
    expect((await api(access_token, 'GET', '/records/changes?since=0')).status).toBe(200);
  });

  test('is refused if the account is no longer as shown', async () => {
    const robin = await person();
    await change(server, admin, robin.id, 'suspend');
    await refused(await change(server, admin, robin.id, 'suspend'), 409, 'person_changed');
    await refused(await change(server, admin, robin.id, 'make_admin'), 409, 'person_changed');
    await refused(await act(server, admin, 'link', { id: robin.id }), 409, 'person_suspended');
  });
});

describe('someone who was removed', () => {
  test('can read for 30 days, on a new device as well, and write nothing', async () => {
    const robin = await person();
    const { access_token } = await appOf(robin.cookie);
    await api(access_token, 'POST', '/records/batch', batch(1));
    await api(access_token, 'PUT', '/envelopes/key', { base: 0, body: 'AAAA' });
    await change(server, admin, robin.id, 'remove');

    const cookie = cookieFrom(await server.signIn('robin'));
    const { username, deletedFrom } = await stateFor(cookie);
    expect({ username, deletedFrom }).toEqual({
      username: 'robin',
      deletedFrom: server.time / 1000 + 30 * 24 * 60 * 60,
    });
    const other = await appOf(cookie);
    for (const token of [access_token, other.access_token]) {
      const get = { records: [{ collection: id(1), id: id(1) }] };
      expect((await api(token, 'POST', '/records/get', get)).status).toBe(200);
      for (const route of [
        '/records/changes?since=0',
        '/envelopes',
        '/envelopes/key',
        '/blobs',
        '/events',
      ]) {
        expect((await api(token, 'GET', route)).status).toBe(200);
      }
      for (const [method, route, body] of [
        ['POST', '/records/batch', batch(2)],
        ['PUT', '/envelopes/key', { base: 1, body: 'BBBB' }],
        ['DELETE', '/envelopes/key'],
        ['POST', '/blobs', { id: id(3), size: 4 }],
        ['PATCH', `/blobs/${id(3)}`, new Uint8Array(4)],
        ['POST', `/blobs/${id(3)}/commit`, { sha256: 'AAAA' }],
        ['DELETE', `/blobs/${id(3)}`],
        ['POST', '/connections/end-others'],
        ['GET', '/link/homes'],
        ['GET', '/proxy/targets'],
        ['POST', '/proxy/targets', { origin: 'https://api.example.com' }],
      ] as const) {
        await refused(await api(token, method, route, body), 403, 'read_only');
      }
    }
    const headers = { Cookie: cookie };
    await refused(await server.post('/auth/homes', { name: 'attic' }, headers), 403, 'read_only');
    const target = { domain: 'example.notes', origin: '*' };
    await refused(await server.post('/auth/targets/approve', target, headers), 403, 'read_only');
    expect((await server.get('/auth/apps', headers)).status).toBe(200);
  });

  test('is no admin any more', async () => {
    const kim = await person('kim', 'admin');
    await change(server, admin, kim.id, 'remove');
    expect((await stateFor(kim.cookie)).managesPeople).toBeUndefined();
    expect((await server.get('/auth/people', { Cookie: kim.cookie })).status).toBe(403);
  });

  test('can be taken back, and then writes again', async () => {
    const robin = await person();
    const { access_token } = await appOf(robin.cookie);
    await change(server, admin, robin.id, 'remove');
    expect((await change(server, admin, robin.id, 'reinstate')).status).toBe(204);
    expect((await api(access_token, 'POST', '/records/batch', batch(1))).status).toBe(200);
    server.time += 60 * day;
    deleteRemoved(server, () => server.time);
    expect(count('users')).toBe(2);
  });

  test('is deleted after 30 days, with everything, and nobody else is', async () => {
    const [robin, kim] = [await person('robin'), await person('kim')];
    const [theirs, others] = [await appOf(robin.cookie), await appOf(kim.cookie)];
    const file = randomBytes(1000);
    for (const { access_token } of [theirs, others]) {
      await api(access_token, 'POST', '/records/batch', batch(1));
      await api(access_token, 'PUT', '/envelopes/key', { base: 0, body: 'AAAA' });
      await api(access_token, 'POST', '/proxy/targets', { origin: 'https://api.example.com' });
      for (const n of [1, 2]) {
        await api(access_token, 'POST', '/blobs', { id: id(n), size: file.length });
        await api(access_token, 'PATCH', `/blobs/${id(n)}`, file);
      }
      const sha256 = new Bun.CryptoHasher('sha256').update(file).digest('base64url');
      expect((await api(access_token, 'POST', `/blobs/${id(1)}/commit`, { sha256 })).status).toBe(
        200,
      );
    }
    for (const { cookie } of [robin, kim]) {
      await server.post('/auth/homes', { name: 'attic' }, { Cookie: cookie });
    }
    const files = () =>
      readdirSync(server.dir, { recursive: true, withFileTypes: true }).filter(
        (entry) => entry.isFile() && /\/(blobs|uploads)\//.test(path(entry.parentPath, '/')),
      ).length;
    expect(files()).toBe(4);
    const tables = ['records', 'envelopes', 'blobs', 'uploads', 'sequences'];
    const orgId = server.control
      .query<{ id: string }, []>('SELECT id FROM organisations')
      .get()?.id;
    const stored = () =>
      server.tenants.use(orgId ?? '', (db) =>
        tables.map(
          (table) =>
            db.query<{ n: number }, []>(`SELECT count(DISTINCT space) AS n FROM ${table}`).get()?.n,
        ),
      );
    expect(stored()).toEqual([2, 2, 2, 2, 2]);

    await change(server, admin, robin.id, 'remove');
    server.time += 30 * day - 1000;
    deleteRemoved(server, () => server.time);
    expect(count('users')).toBe(3);
    server.time += 1000;
    deleteRemoved(server, () => server.time);

    expect(stored()).toEqual([1, 1, 1, 1, 1]);
    expect(files()).toBe(2);
    expect(count('users')).toBe(2);
    for (const table of ['spaces', 'grants', 'refresh_tokens', 'codes', 'proxy_targets', 'homes']) {
      const rows = JSON.stringify(server.control.query(`SELECT * FROM ${table}`).all());
      expect(rows).not.toContain(robin.id);
    }
    expect(count('grants')).toBe(1);
    // The username is free again, and the name is nowhere in the list of what happened.
    admin = cookieFrom(await server.signIn());
    const { log } = await peopleFor(server, admin);
    expect(log[0]).toMatchObject({ event: 'person.removed', actor: 'chris', subject: null });
    const { secret } = await invite(server, admin);
    expect((await join(server, secret, 'robin')).status).toBe(204);
  });
});

describe('a new sign-in link', () => {
  test('sets a new password, ends the old accesses and leaves the data', async () => {
    const robin = await person();
    const { app, access_token, refresh_token } = await appOf(robin.cookie);
    await api(access_token, 'POST', '/records/batch', batch(1));
    const { secret } = await renew(server, admin, robin.id);

    // Until it is used, nothing has changed.
    expect((await api(access_token, 'GET', '/records/changes?since=0')).status).toBe(200);
    const look = await server.post('/auth/join/look', { secret });
    expect(await look.json()).toEqual({ renews: true, username: 'robin' });

    const started = await server.prepareSignIn('robin');
    const cookie = cookieFrom(await join(server, secret, '', newPassword));
    expect(await stateFor(cookie)).toMatchObject({ signedIn: true, username: 'robin' });
    expect((await stateFor(robin.cookie)).signedIn).toBe(false);
    expect((await api(access_token, 'GET', '/records/changes?since=0')).status).toBe(401);
    expect((await app.refresh(refresh_token)).status).toBe(400);
    await refused(await server.signIn('robin', password), 401, 'login_failed');
    // Begun with the old password before, finished after.
    await refused(await server.post('/auth/login/finish', started), 401, 'login_failed');
    expect((await server.signIn('robin', newPassword)).status).toBe(204);

    const again = await appOf(cookie);
    const feed = await api(again.access_token, 'GET', '/records/changes?since=0');
    expect(await feed.text()).toContain(id(1));
    expect(count('users')).toBe(2);
  });

  test('voids what an admin with the old password has let in', async () => {
    const kim = await person('kim', 'admin');
    const theirs = await invite(server, kim.cookie);
    const { secret } = await renew(server, admin, kim.id);
    const app = await TestApp.register(server);
    // An approval that began before, and whose body takes until after.
    const body = { ...app.request(), approve: true, otherOrigins: [] };
    const slow = postSlowly('/oauth/approve', body, { Cookie: kim.cookie });
    await join(server, secret, '', newPassword);
    slow.finish();
    await refused(await slow.answer, 401, 'not_signed_in');
    expect((await server.post('/auth/join/look', { secret: theirs.secret })).status).toBe(410);
  });

  test('takes back which addresses the apps may reach', async () => {
    const robin = await person();
    await appOf(robin.cookie);
    const target = { domain: 'example.notes', origin: '*' };
    const allowed = await server.post('/auth/targets/approve', target, { Cookie: robin.cookie });
    expect(allowed.status).toBe(204);
    const { secret } = await renew(server, admin, robin.id);
    const cookie = cookieFrom(await join(server, secret, '', newPassword));
    const { access_token } = await appOf(cookie);
    const reach = await api(access_token, 'GET', '/proxy/targets');
    expect(await reach.json()).toMatchObject({ any: false, targets: [] });
  });

  test('works once, for a day, and only the latest one', async () => {
    const robin = await person();
    const first = await renew(server, admin, robin.id);
    const second = await renew(server, admin, robin.id);
    await refused(await startJoin(server, first.secret, '').answer, 410, 'invitation_gone');
    await join(server, second.secret, '', newPassword);
    await refused(await startJoin(server, second.secret, '').answer, 410, 'invitation_gone');
    const third = await renew(server, admin, robin.id);
    server.time += day;
    await refused(await startJoin(server, third.secret, '').answer, 410, 'invitation_gone');
  });

  test('is void once the person is suspended', async () => {
    const robin = await person();
    const { secret } = await renew(server, admin, robin.id);
    const body = await prepareJoin(server, secret, '', newPassword);
    await change(server, admin, robin.id, 'suspend');
    await refused(await server.post('/auth/join/finish', body), 410, 'invitation_gone');
  });
});

describe('the page', () => {
  test('shows who there is, what they use and what was done, but no sign-ins', async () => {
    const robin = await person();
    const { access_token } = await appOf(robin.cookie);
    await api(access_token, 'POST', '/records/batch', batch(1, 'A'.repeat(400)));
    await invite(server, admin, { username: 'kim', role: 'admin' });
    const { people, invitations, log } = await peopleFor(server, admin);
    expect(people).toMatchObject([
      { username: 'chris', role: 'admin', state: 'active', you: true, bytes: 0 },
      { username: 'robin', role: 'member', state: 'active', you: false, bytes: 300 + 512 },
    ]);
    expect(invitations).toMatchObject([{ username: 'kim', role: 'admin', renews: false }]);
    expect(log.map(({ event, actor, subject }) => [event, actor, subject])).toEqual([
      ['person.invited', 'chris', null],
      ['person.joined', 'robin', 'robin'],
      ['person.invited', 'chris', null],
    ]);
  });

  test('forgets after a year', async () => {
    await invite(server, admin);
    server.time += 366 * day;
    tidy(server.control, server.tenants, () => server.time);
    expect(count('audit_log')).toBe(0);
    expect(count('invitations')).toBe(0);
  });
});

describe('without a group', () => {
  beforeEach(() => {
    server.stop();
    server = new TestServer();
  });

  test('there is nothing about people, and the server says so', async () => {
    const cookie = await signedIn(server);
    expect((await stateFor(cookie)).managesPeople).toBeUndefined();
    expect((await server.get('/auth/people', { Cookie: cookie })).status).toBe(404);
    const mode = async () =>
      v.parse(Discovery, await (await server.get('/.well-known/hestia')).json()).mode;
    expect(await mode()).toBe('easy');
  });
});

describe('the command line', () => {
  const cli = async (dir: string, ...args: string[]) => {
    const run = Bun.spawn(['bun', path(import.meta.dir, '../cli.ts'), ...args], {
      env: { ...process.env, HESTIA_PUBLIC_URL: origin, HESTIA_DATA_DIR: dir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, error] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
    ]);
    return { out, error, code: await run.exited };
  };

  test('lets the only person back in, without a group too, beside the running server', async () => {
    const alone = new TestServer();
    try {
      // The command goes by the real clock.
      alone.time = Date.now();
      await signedIn(alone);
      expect((await cli(alone.dir, 'people')).out).toBe('chris\tadmin\tactive\n');
      const { out } = await cli(alone.dir, 'link', 'Chris');
      const secret = /#([\w-]{43})\n/.exec(out)?.[1] ?? '';
      expect((await join(alone, secret, '', newPassword)).status).toBe(204);
      expect((await alone.signIn('chris', newPassword)).status).toBe(204);
    } finally {
      alone.stop();
    }
  });

  test('says what is wrong', async () => {
    expect(await cli(server.dir, 'link', 'nobody')).toMatchObject({
      error: 'There is no such person here.\n',
      code: 1,
    });
    expect((await cli(server.dir)).error).toStartWith('Usage:');
    expect((await cli(path(server.dir, 'orgs'), 'people')).error).toContain('no Hestia');
  });
});

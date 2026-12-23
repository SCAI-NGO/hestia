// SPDX-License-Identifier: AGPL-3.0-only

// With OPAQUE's real client on the other side. The tests on concurrent finishes, unknown usernames and decoys carry
// over the points of Chatsundere's apps/auth-service/tests/{integration/login-opaque,routes/login-enumeration,
// opaque/server-setup}.test.ts (commit 0fab153), without its wrapped keys: here no key depends on the login
// (docs/adr/0006).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { client } from '@serenity-kit/opaque';
import { AuthState, ErrorBody, LoginStartResponse } from 'hestia-protocol';
import * as v from 'valibot';
import { cookieFrom, origin, TestServer } from '../testing.ts';
import { normaliseUsername } from './people.ts';
import { readSession } from './sessions.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

const codeOf = async (response: Response) => v.parse(ErrorBody, await response.json()).error.code;
const stateFor = async (cookie = '') =>
  v.parse(AuthState, await (await server.get('/auth/state', { Cookie: cookie })).json());
const count = (table: string) =>
  server.control.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n;

describe('setting up', () => {
  test('a new server says that it needs an account', async () =>
    expect(await stateFor()).toEqual({
      needsSetup: true,
      signedIn: false,
      brand: { name: 'Hestia' },
    }));

  test('the setup token is needed, and wrong ones are refused', async () => {
    for (const token of ['', 'wrong', `${server.setupToken}x`]) {
      const response = await server.startSetup(token);
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe('setup_token_wrong');
    }
    expect((await server.startSetup()).status).toBe(200);
  });

  test('an account can be created once', async () => {
    const token = server.setupToken;
    expect((await server.setUp()).status).toBe(204);
    const second = await server.startSetup(token);
    expect(second.status).toBe(409);
    expect(await codeOf(second)).toBe('already_set_up');
  });

  test('of two people finishing at once, one gets the account', async () => {
    const bodies = [await server.prepareSetup('chris'), await server.prepareSetup('robin')];
    const responses = await Promise.all(bodies.map((b) => server.post('/auth/setup/finish', b)));
    expect(responses.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(count('users')).toBe(1);
    expect(count('organisations')).toBe(1);
    expect(readdirSync(join(server.dir, 'orgs'))).toHaveLength(1);
  });

  test('creating the account creates organisation, space and user', async () => {
    const cookie = cookieFrom(await server.setUp());
    const user = server.control
      .query<{ id: string; org_id: string; username: string; role: string }, []>(
        'SELECT id, org_id, username, role FROM users',
      )
      .get();
    expect(user).toMatchObject({ username: 'chris', role: 'admin' });
    expect(server.control.query('SELECT id FROM organisations').all()).toEqual([
      { id: user?.org_id },
    ]);
    const spaces = server.control
      .query<{ id: string; org_id: string; owner_user_id: string }, []>('SELECT * FROM spaces')
      .all();
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatchObject({ org_id: user?.org_id ?? '', owner_user_id: user?.id ?? '' });
    expect(existsSync(join(server.dir, 'orgs', user?.org_id ?? '', 'data.sqlite'))).toBe(true);

    const request = new Request(origin, { headers: { Cookie: cookie } });
    expect(readSession(server.control, server.config, request, () => server.time)).toEqual({
      userId: user?.id ?? '',
      orgId: user?.org_id ?? '',
      spaceId: spaces[0]?.id ?? '',
      role: 'admin',
      removedAt: null,
    });
    expect(await stateFor(cookie)).toMatchObject({
      needsSetup: false,
      signedIn: true,
      username: 'chris',
    });
  });

  test('a failure half-way creates nothing, and setting up still works', async () => {
    const use = server.tenants.use;
    server.tenants.use = () => {
      throw new Error('synthetic: the disk is full');
    };
    const { error } = console;
    console.error = () => {};
    try {
      expect((await server.setUp()).status).toBe(500);
    } finally {
      console.error = error;
      server.tenants.use = use;
    }
    for (const table of ['organisations', 'users', 'spaces', 'sessions']) {
      expect(count(table)).toBe(0);
    }
    expect((await server.setUp()).status).toBe(204);
  });

  // Stored as it is, it would claim the server for an account nobody can sign in to.
  test('refuses a registration record that is none', async () => {
    const { flowId } = await server.prepareSetup();
    const registrationRecord = Buffer.alloc(192).toString('base64url');
    const response = await server.post('/auth/setup/finish', { flowId, registrationRecord });
    expect(response.status).toBe(400);
    expect((await stateFor()).needsSetup).toBe(true);
  });

  test('refuses a registration request that is none', async () => {
    const { setupToken } = server;
    const body = { setupToken, username: 'chris', registrationRequest: 'AAAA' };
    expect((await server.post('/auth/setup/start', body)).status).toBe(400);
  });

  test.each(['', 'a b', 'x'.repeat(65)])('refuses the username %p', async (username) => {
    const response = await server.startSetup(server.setupToken, username);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('bad_username');
  });

  test('the eleventh attempt in a minute waits', async () => {
    for (let i = 0; i < 10; i++) expect((await server.startSetup('wrong')).status).toBe(403);
    expect((await server.startSetup()).status).toBe(429);
    server.time += 60_000;
    expect((await server.startSetup()).status).toBe(200);
  });
});

describe('usernames', () => {
  test('one spelling for all ways to type it', () => {
    expect(normaliseUsername(' Chris\n')).toBe('chris');
    expect(normaliseUsername('ＣＨＲＩＳ')).toBe('chris');
    // u and a combining diaeresis become one letter.
    expect(normaliseUsername('Ju\u0308rgen')).toBe('j\u00fcrgen');
    expect(normaliseUsername('a.b_c-9')).toBe('a.b_c-9');
  });
  test.each(['a/b', 'a@b', '<b>', 'a\u200bb'])('refuses %j', (raw) =>
    expect(() => normaliseUsername(raw)).toThrow(),
  );
});

describe('signing in', () => {
  beforeEach(async () => {
    await server.setUp();
  });

  test('the right password signs in', async () => {
    const response = await server.signIn();
    expect(response.status).toBe(204);
    expect(await stateFor(cookieFrom(response))).toMatchObject({ signedIn: true });
  });

  test('a wrong password does not', async () => {
    const response = await server.signIn('chris', 'something else');
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe('login_failed');
    expect(response.headers.get('Set-Cookie')).toBeNull();
  });

  test.each(['Chris', ' chris ', 'CHRIS'])('%p signs in as chris', async (username) =>
    expect((await server.signIn(username)).status).toBe(204),
  );

  test('a flow works once', async () => {
    const body = await server.prepareSignIn();
    expect((await server.post('/auth/login/finish', body)).status).toBe(204);
    const replay = await server.post('/auth/login/finish', body);
    expect(replay.status).toBe(410);
    expect(await codeOf(replay)).toBe('flow_gone');
  });

  test('a flow does not survive a wrong answer', async () => {
    const body = await server.prepareSignIn();
    const wrong = { ...body, finishLoginRequest: Buffer.alloc(64).toString('base64url') };
    expect((await server.post('/auth/login/finish', wrong)).status).toBe(401);
    expect((await server.post('/auth/login/finish', body)).status).toBe(410);
  });

  test('of two finishes at once, one wins', async () => {
    const body = await server.prepareSignIn();
    const responses = await Promise.all(
      [body, body].map((b) => server.post('/auth/login/finish', b)),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([204, 410]);
  });

  test('a flow ends after 60 seconds', async () => {
    const [early, late] = [await server.prepareSignIn(), await server.prepareSignIn()];
    server.time += 59_999;
    expect((await server.post('/auth/login/finish', early)).status).toBe(204);
    server.time += 1;
    expect((await server.post('/auth/login/finish', late)).status).toBe(410);
  });

  test('the eleventh sign-in in a minute waits', async () => {
    for (let i = 0; i < 10; i++) expect((await server.signIn(`someone${i}`)).status).toBe(401);
    const { startLoginRequest } = client.startLogin({ password: 'x' });
    const body = { username: 'chris', startLoginRequest };
    const response = await server.post('/auth/login/start', body);
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(await codeOf(response)).toBe('too_many_requests');
    server.time += 60_000;
    expect((await server.signIn()).status).toBe(204);
  });

  test('a username has its limit across addresses, however it is typed', async () => {
    const { startLoginRequest } = client.startLogin({ password: 'x' });
    const start = (username: string, address: string) =>
      server.post('/auth/login/start', { username, startLoginRequest }, {}, address);
    // Generous: whoever knows a name could otherwise keep its owner out with a few attempts.
    for (let i = 0; i < 100; i++) {
      expect((await start(i % 2 ? 'chris' : ' CHRIS', `192.0.2.${i}`)).status).toBe(200);
    }
    expect((await start('chris', '192.0.2.200')).status).toBe(429);
    expect((await start('robin', '192.0.2.200')).status).toBe(200);
  });

  test('an address over its limit uses up nothing of a username', async () => {
    const { startLoginRequest } = client.startLogin({ password: 'x' });
    const start = (username: string, address: string) =>
      server.post('/auth/login/start', { username, startLoginRequest }, {}, address);
    for (let i = 0; i < 10; i++) await start(`someone${i}`, '192.0.2.1');
    for (let i = 0; i < 10; i++) expect((await start('chris', '192.0.2.1')).status).toBe(429);
    expect((await start('chris', '192.0.2.2')).status).toBe(200);
  });
});

describe('an unknown username', () => {
  // The first 32 bytes of the answer are the password's blinded element, evaluated under the user's identity: for one
  // request they change with the identity only.
  const evaluated = async (username: string, startLoginRequest: string) => {
    const response = await server.post('/auth/login/start', { username, startLoginRequest });
    const body = v.parse(LoginStartResponse, await response.json());
    return Buffer.from(body.loginResponse, 'base64url').subarray(0, 32).toString('hex');
  };
  beforeEach(async () => {
    await server.setUp();
  });

  test('gets an answer of the same shape as a known one', async () => {
    const { startLoginRequest } = client.startLogin({ password: 'x' });
    const shapes = [];
    for (const username of ['chris', 'nobody']) {
      const response = await server.post('/auth/login/start', { username, startLoginRequest });
      const body = v.parse(LoginStartResponse, await response.json());
      const lengths = [body.flowId.length, body.loginResponse.length];
      shapes.push([response.status, [...response.headers.keys()], Object.keys(body), lengths]);
    }
    expect(shapes[1]).toEqual(shapes[0]);
  });

  test('fails at the end like a wrong password', async () => {
    const [unknown, wrong] = [await server.signIn('nobody'), await server.signIn('chris', 'x')];
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  test('gets the same decoy identity each time, also after a restart', async () => {
    const { startLoginRequest } = client.startLogin({ password: 'x' });
    const first = await evaluated('nobody', startLoginRequest);
    expect(await evaluated(' NOBODY', startLoginRequest)).toBe(first);
    expect(await evaluated('somebody', startLoginRequest)).not.toBe(first);
    server.restart();
    expect(await evaluated('nobody', startLoginRequest)).toBe(first);
  });
});

describe('restarts', () => {
  test('a restart keeps the account and the session', async () => {
    const cookie = cookieFrom(await server.setUp());
    server.restart();
    expect(server.setupToken).toBe('');
    expect(await stateFor(cookie)).toMatchObject({ needsSetup: false, signedIn: true });
    expect((await server.signIn()).status).toBe(204);
  });

  test('a restart before setting up makes a new token, and the old one stops working', async () => {
    const old = server.setupToken;
    server.restart();
    expect((await server.startSetup(old)).status).toBe(403);
    expect((await server.startSetup()).status).toBe(200);
  });

  // A new setup would make every password wrong, without a word.
  test('refuses to start when the OPAQUE setup is gone but the account is not', async () => {
    await server.setUp();
    server.control.run("DELETE FROM settings WHERE key = 'opaque_setup'");
    expect(() => server.restart()).toThrow('OPAQUE');
    expect(() => server.restart()).toThrow('OPAQUE');
  });
});

describe('signing out', () => {
  test('ends this session only', async () => {
    const one = cookieFrom(await server.setUp());
    const two = cookieFrom(await server.signIn());
    const response = await server.post('/auth/logout', {}, { Cookie: one });
    expect(response.status).toBe(204);
    expect(response.headers.get('Set-Cookie')).toMatch(/^__Host-hestia_session=;.*Secure/);
    expect((await stateFor(one)).signedIn).toBe(false);
    expect((await stateFor(two)).signedIn).toBe(true);
  });
  test('is fine without a session', async () =>
    expect((await server.post('/auth/logout')).status).toBe(204));
});

describe('what comes in', () => {
  test.each([
    ['no JSON', '{'],
    ['the wrong shape', '{"username": 1}'],
    ['null', 'null'],
  ])('refuses %s', async (_, body) => {
    const response = await server.postRaw('/auth/login/start', body);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('bad_request');
  });
  test('refuses a large body', async () => {
    const response = await server.post('/auth/login/start', { username: 'x'.repeat(20_000) });
    expect(response.status).toBe(413);
    expect(await codeOf(response)).toBe('too_large');
  });
  test('answers are not kept by caches', async () =>
    expect((await server.get('/auth/state')).headers.get('Cache-Control')).toBe('no-store'));
});

test('another brand takes the place of the name', async () => {
  server.stop();
  server = new TestServer({ HESTIA_BRAND_NAME: 'Synthetic Brand' });
  expect((await stateFor()).brand.name).toBe('Synthetic Brand');
});

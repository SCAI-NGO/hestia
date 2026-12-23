// SPDX-License-Identifier: AGPL-3.0-only

// The cases on rotation, reuse, unknown tokens and simultaneous rotation come from Chatsundere's
// apps/auth-service/tests/integration/jwt.test.ts (commit 0fab153). Its roles do not exist here.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { OAuthErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { TestServer } from '../testing.ts';
import { spaceNames } from './keys.ts';
import { decode, signedIn, TestApp, tokensOf } from './testing.ts';

let server: TestServer;
let cookie: string;
let app: TestApp;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  app = await TestApp.register(server);
});
afterEach(() => server.stop());

async function invalidGrant(response: Response) {
  expect(response.status).toBe(400);
  expect(v.parse(OAuthErrorBody, await response.json()).error).toBe('invalid_grant');
}
const liveTokens = () =>
  server.control
    .query<{ n: number }, []>(
      `SELECT count(*) AS n FROM refresh_tokens JOIN grants ON grants.id = grant_id
       WHERE used_at IS NULL AND revoked_at IS NULL`,
    )
    .get()?.n;

test('an access token names audience and grant, nothing else, and lasts 600 s', async () => {
  const { access_token } = await app.connect(cookie);
  const row = (sql: string) => server.control.query<{ id: string }, []>(sql).get()?.id;
  const iat = server.time / 1000;
  expect(decode(access_token)).toEqual({
    iss: 'https://hestia.example',
    aud: 'hestia-core',
    grant: row('SELECT id FROM grants'),
    iat,
    exp: iat + 600,
  });
});

test('the answer names the space: the same for each of its devices and after a restart, another for each app', async () => {
  const { space, refresh_token } = await app.connect(cookie);
  expect(space).toMatch(/^[\w-]{22}$/);
  const ids = server.control.query<{ id: string }, []>('SELECT id FROM spaces').all();
  expect(ids.map(({ id }) => id)).not.toContain(space);
  expect((await app.connect(cookie)).space).toBe(space);

  const elsewhere = await TestApp.register(server, 'https://elsewhere.example');
  expect((await elsewhere.connect(cookie)).space).toBe(space);
  const tasks = await TestApp.register(server, 'https://tasks.example', 'example.tasks');
  expect((await tasks.connect(cookie)).space).not.toBe(space);

  server.restart();
  expect((await tokensOf(await app.refresh(refresh_token))).space).toBe(space);
});

test('two people have two spaces, and another server names them differently', async () => {
  const { space } = await app.connect(cookie);
  const grant = { spaceId: 'one', domain: 'example.notes' };
  const name = spaceNames(server.control);
  expect(name(grant)).not.toBe(name({ ...grant, spaceId: 'two' }));
  // No two pairs run together into one text.
  expect(name({ spaceId: 'a', domain: 'b.c' })).not.toBe(name({ spaceId: 'a.b', domain: 'c' }));
  const other = new TestServer();
  expect(spaceNames(other.control)(grant)).not.toBe(name(grant));
  other.stop();
  expect(space).not.toBe(name(grant));
});

test('a refresh token is replaced at each use, with the same rights', async () => {
  const first = await app.connect(cookie);
  server.time += 3_600_000;
  const response = await app.refresh(first.refresh_token);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const second = await tokensOf(response);
  expect(second.refresh_token).not.toBe(first.refresh_token);
  const { iat, exp, ...rights } = decode(second.access_token);
  expect(decode(first.access_token)).toMatchObject(rights);
  expect(iat).toBe(server.time / 1000);
  expect((await app.refresh(second.refresh_token)).status).toBe(200);
});

test('a second use of a refresh token ends the grant, its successor included', async () => {
  const first = await app.connect(cookie);
  const second = await tokensOf(await app.refresh(first.refresh_token));
  server.time += 61_000;
  await invalidGrant(await app.refresh(first.refresh_token));
  await invalidGrant(await app.refresh(second.refresh_token));
  expect(liveTokens()).toBe(0);
});

describe('a renewal whose answer was lost', () => {
  test('may be repeated within 60 seconds', async () => {
    const first = await app.connect(cookie);
    await app.refresh(first.refresh_token);
    server.time += 60_000;
    const third = await tokensOf(await app.refresh(first.refresh_token));
    expect(liveTokens()).toBe(1);
    server.time += 3_600_000;
    expect((await app.refresh(third.refresh_token)).status).toBe(200);
  });

  test('gains no time by being repeated', async () => {
    const first = await app.connect(cookie);
    await app.refresh(first.refresh_token);
    server.time += 40_000;
    expect((await app.refresh(first.refresh_token)).status).toBe(200);
    server.time += 40_000;
    await invalidGrant(await app.refresh(first.refresh_token));
    expect(liveTokens()).toBe(0);
  });

  test('is over once the successor was used: then the old token ends the grant', async () => {
    const first = await app.connect(cookie);
    const second = await tokensOf(await app.refresh(first.refresh_token));
    await app.refresh(second.refresh_token);
    await invalidGrant(await app.refresh(first.refresh_token));
    expect(liveTokens()).toBe(0);
  });

  test('voids the lost successor: if it turns up, somebody has both, and the grant ends', async () => {
    const first = await app.connect(cookie);
    const lost = await tokensOf(await app.refresh(first.refresh_token));
    const third = await tokensOf(await app.refresh(first.refresh_token));
    await invalidGrant(await app.refresh(lost.refresh_token));
    await invalidGrant(await app.refresh(third.refresh_token));
  });

  test('another client cannot repeat it', async () => {
    const first = await app.connect(cookie);
    const second = await tokensOf(await app.refresh(first.refresh_token));
    await invalidGrant(await app.refresh(first.refresh_token, { client_id: 'another' }));
    expect((await app.refresh(second.refresh_token)).status).toBe(200);
  });
});

test('what has been used up is cleared away after a day', async () => {
  let { refresh_token } = await app.connect(cookie);
  for (let n = 0; n < 5; n++) {
    server.time += 86_401_000;
    ({ refresh_token } = await tokensOf(await app.refresh(refresh_token)));
  }
  const count = (table: string) =>
    server.control.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n;
  expect([count('refresh_tokens'), count('codes')]).toEqual([2, 0]);
});

test('that ends only this one grant, not that of another device', async () => {
  const laptop = await app.connect(cookie);
  const phone = await app.connect(cookie);
  await app.refresh(laptop.refresh_token);
  server.time += 61_000;
  await invalidGrant(await app.refresh(laptop.refresh_token));
  expect((await app.refresh(phone.refresh_token)).status).toBe(200);
});

test('revoking ends the access, also with a token that has been replaced already', async () => {
  const revoke = (token: string, client_id = app.clientId) =>
    server.postRaw('/oauth/revoke', new URLSearchParams({ token, client_id }).toString(), {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: app.origin,
    });
  const first = await app.connect(cookie);
  const second = await tokensOf(await app.refresh(first.refresh_token));
  // Whoever asks learns nothing: not whether the token exists, nor whose it is.
  for (const answer of [
    await revoke('unknown'),
    await revoke(second.access_token),
    await revoke(second.refresh_token, 'another'),
  ]) {
    expect([answer.status, await answer.text()]).toEqual([200, '']);
  }
  expect(liveTokens()).toBe(1);
  const answer = await revoke(first.refresh_token);
  expect([answer.status, await answer.text()]).toEqual([200, '']);
  await invalidGrant(await app.refresh(second.refresh_token));
  expect((await revoke('')).status).toBe(400);
});

test('an unknown token is refused', async () => {
  await invalidGrant(await app.refresh('not-a-real-token'));
  // An access token is not a refresh token.
  await invalidGrant(await app.refresh((await app.connect(cookie)).access_token));
});

test('never two good successors when one token is used twice at once', async () => {
  for (let i = 0; i < 12; i++) {
    const { refresh_token } = await app.connect(cookie);
    const answers = await Promise.all([app.refresh(refresh_token), app.refresh(refresh_token)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 200]);
    // The later one counts as the repetition of the other.
    expect(liveTokens()).toBe(i + 1);
  }
});

test('another client cannot use the token, nor use it up', async () => {
  const other = await TestApp.register(server, 'https://other.example', 'example.other');
  const { refresh_token } = await app.connect(cookie);
  await invalidGrant(await app.refresh(refresh_token, { client_id: other.clientId }));
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

test('asking for more at a refresh gives no more', async () => {
  const { refresh_token } = await app.connect(cookie);
  const tokens = await tokensOf(await app.refresh(refresh_token, { scope: 'records blobs' }));
  expect(tokens.scope).toBe('records');
});

test('a suspended person gets no new tokens, and keeps the grant for later', async () => {
  const { refresh_token } = await app.connect(cookie);
  server.control.run("UPDATE users SET status = 'suspended'");
  await invalidGrant(await app.refresh(refresh_token));
  server.control.run("UPDATE users SET status = 'active'");
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

test('a refresh token survives a restart', async () => {
  const { refresh_token } = await app.connect(cookie);
  server.restart();
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

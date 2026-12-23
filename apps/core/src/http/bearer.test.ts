// SPDX-License-Identifier: AGPL-3.0-only

// The cases on revocation come from Chatsundere's apps/auth-service/tests/integration/bearer-revocation.test.ts, those
// on issuer, expiry, garbage and algorithm from apps/sync-service/tests/verify-token.test.ts (commit 0fab153). Its
// deny list by token and by time does not exist here: the grant itself is looked up at each request.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { ErrorBody } from 'hestia-protocol';
import { Hono } from 'hono';
import { generateKeyPair, SignJWT } from 'jose';
import * as v from 'valibot';
import { tokenKey } from '../oauth/keys.ts';
import { decode, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';
import { type AccessEnv, bearer } from './bearer.ts';
import { onError } from './errors.ts';

let server: TestServer;
let probe: Hono<AccessEnv>;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  const cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
  // Routes of its own, which show what `bearer` found out.
  const requireBearer = bearer({
    config: server.config,
    control: server.control,
    now: () => server.time,
  });
  probe = new Hono<AccessEnv>();
  probe.onError(onError);
  probe.get('/records', requireBearer('records'), (c) => c.json(c.var.access));
  probe.get('/blobs', requireBearer('blobs'), (c) => c.json(c.var.access));
});
afterEach(() => server.stop());

const use = async (authorization?: string, path = '/records') =>
  probe.request(path, { headers: authorization ? { Authorization: authorization } : {} });

/** A token like ours but for `changes`, signed with our own key unless `sign` says otherwise. */
async function forge(
  changes: Record<string, unknown>,
  alg = 'HS256',
  key: Parameters<SignJWT['sign']>[0] = tokenKey(server.control),
) {
  return new SignJWT({ ...decode(token), ...changes }).setProtectedHeader({ alg }).sign(key);
}

async function refused(response: Response) {
  expect(response.status).toBe(401);
  expect(response.headers.get('WWW-Authenticate')).toMatch(
    /^Bearer scope="records", error="invalid_token", error_description="[^"]+"$/,
  );
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe('invalid_token');
}

test('a good token says who asks, and for which data', async () => {
  const response = await use(`Bearer ${token}`);
  expect(response.status).toBe(200);
  const { grant, exp } = decode(token);
  const { control } = server;
  const id = (table: string) =>
    control.query<{ id: string }, []>(`SELECT id FROM ${table}`).get()?.id;
  expect(await response.json()).toEqual({
    orgId: id('organisations'),
    userId: id('users'),
    spaceId: id('spaces'),
    domain: 'example.notes',
    grantId: String(grant),
    expiresAt: Number(exp),
  });
  expect((await use(`bearer ${token}`)).status).toBe(200);
});

test('our forgeries are good, so what is refused below is refused for its difference', async () =>
  expect((await use(`Bearer ${await forge({})}`)).status).toBe(200));

test.each([undefined, 'Basic abc', 'Bearer'])(
  'without a token (%p) it asks for one and names no error',
  async (authorization) => {
    const response = await use(authorization);
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe('Bearer scope="records"');
    expect(v.parse(ErrorBody, await response.json()).error.code).toBe('token_missing');
  },
);

test('a token for another audience is refused', async () => {
  await refused(await use(`Bearer ${await forge({ aud: 'hestia-proxy' })}`));
  await refused(await use(`Bearer ${await forge({ aud: undefined })}`));
});

test('a token of another issuer is refused', async () =>
  refused(await use(`Bearer ${await forge({ iss: 'https://other.example' })}`)));

test('a token ends after 600 seconds, and one without an end never counts', async () => {
  await refused(await use(`Bearer ${await forge({ exp: undefined })}`));
  server.time += 599_000;
  expect((await use(`Bearer ${token}`)).status).toBe(200);
  server.time += 1000;
  await refused(await use(`Bearer ${token}`));
});

test('garbage and changed tokens are refused', async () => {
  const [header, , signature] = token.split('.');
  const claims = Buffer.from(JSON.stringify({ ...decode(token), grant: 'another' }));
  await refused(await use('Bearer not.a.jwt'));
  await refused(await use(`Bearer ${header}.${claims.toString('base64url')}.${signature}`));
});

test('only our own key and algorithm count', async () => {
  await refused(await use(`Bearer ${await forge({}, 'HS256', randomBytes(32))}`));
  await refused(await use(`Bearer ${await forge({}, 'HS512', tokenKey(server.control))}`));
  const rsa = await generateKeyPair('RS256');
  await refused(await use(`Bearer ${await forge({}, 'RS256', rsa.privateKey)}`));
  const none = Buffer.from('{"alg":"none"}').toString('base64url');
  await refused(await use(`Bearer ${none}.${token.split('.')[1]}.`));
});

test('a token without the scope is refused', async () => {
  const response = await use(`Bearer ${token}`, '/blobs');
  expect(response.status).toBe(403);
  expect(response.headers.get('WWW-Authenticate')).toMatch(
    /^Bearer scope="blobs", error="insufficient_scope", error_description="[^"]+"$/,
  );
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe('insufficient_scope');
  // Nor does it help to claim one, or somebody else's data: the grant alone counts.
  const claims = { scope: 'records blobs', org: 'other', space: 'other', domain: 'other' };
  const forged = `Bearer ${await forge(claims)}`;
  expect((await use(forged, '/blobs')).status).toBe(403);
  expect(await (await use(forged)).json()).toEqual(await (await use(`Bearer ${token}`)).json());
  // A scope counts as a whole word.
  server.control.run("UPDATE grants SET scopes = 'records-old'");
  expect((await use(`Bearer ${token}`)).status).toBe(403);
});

test('an ended grant is refused at once', async () => {
  server.control.run('UPDATE grants SET revoked_at = 1');
  await refused(await use(`Bearer ${token}`));
});

test('an unknown grant is refused', async () =>
  refused(await use(`Bearer ${await forge({ grant: 'unknown' })}`)));

test('a suspended person is refused at once', async () => {
  server.control.run("UPDATE users SET status = 'suspended'");
  await refused(await use(`Bearer ${token}`));
});

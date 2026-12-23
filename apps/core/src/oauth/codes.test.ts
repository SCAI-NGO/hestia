// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { OAuthErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { TestServer } from '../testing.ts';
import { signedIn, TestApp, tokensOf } from './testing.ts';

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

test('no exchange without the right verifier', async () => {
  const code = await app.code(cookie);
  await invalidGrant(await app.exchange(code, { code_verifier: 'x'.repeat(43) }));
  // The challenge itself passed the person's browser, so it must not do.
  const challenge = app.request().code_challenge ?? '';
  await invalidGrant(await app.exchange(code, { code_verifier: challenge }));
  // The app itself still gets in: a stranger's attempt must not lock it out.
  expect((await app.exchange(code)).status).toBe(200);
});

test('a code belongs to one client and one redirect address', async () => {
  const other = await TestApp.register(server, 'https://other.example', 'example.other');
  const code = await app.code(cookie);
  await invalidGrant(await app.exchange(code, { client_id: other.clientId }));
  await invalidGrant(await app.exchange(code, { redirect_uri: 'https://other.example/' }));
  await invalidGrant(await app.exchange('unknown'));
  expect((await app.exchange(code)).status).toBe(200);
});

test('a code works once, for 60 seconds; a second use ends the grant', async () => {
  const late = await app.code(cookie);
  server.time += 60_000;
  await invalidGrant(await app.exchange(late));

  const code = await app.code(cookie);
  server.time += 59_000;
  const { refresh_token } = await tokensOf(await app.exchange(code));
  // However late and whatever else is wrong: who has a used code should not have it.
  server.time += 3_600_000;
  await invalidGrant(await app.exchange(code, { code_verifier: 'x'.repeat(43) }));
  await invalidGrant(await app.refresh(refresh_token));
});

test('of two exchanges at once, one gets tokens, and they end with the grant', async () => {
  const code = await app.code(cookie);
  const answers = await Promise.all([app.exchange(code), app.exchange(code)]);
  expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
  const winner = answers.find((a) => a.status === 200) as Response;
  await invalidGrant(await app.refresh((await tokensOf(winner)).refresh_token));
});

test('no tokens for a suspended person', async () => {
  const code = await app.code(cookie);
  server.control.run("UPDATE users SET status = 'suspended'");
  await invalidGrant(await app.exchange(code));
});

test('codes and refresh tokens are stored only as hashes', async () => {
  const code = await app.code(cookie);
  const { refresh_token, access_token } = await tokensOf(await app.exchange(code));
  const hashOf = (secret: string) => new Bun.CryptoHasher('sha256').update(secret).digest('hex');
  for (const [table, secret] of [
    ['codes', code],
    ['refresh_tokens', refresh_token],
  ] as const) {
    expect(secret).toMatch(/^[\w-]{43}$/);
    const rows = server.control
      .query<{ hash: string }, []>(`SELECT lower(hex(hash)) AS hash FROM ${table}`)
      .all();
    expect(rows).toEqual([{ hash: hashOf(secret) }]);
  }
  // Nor anywhere else in the database.
  const everything = Buffer.from(server.control.serialize()).toString('latin1');
  expect(everything).toContain('example.notes');
  for (const secret of [code, refresh_token, access_token, app.verifier]) {
    expect(everything).not.toContain(secret);
  }
});

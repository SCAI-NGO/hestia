// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { ApprovalDetails, ApproveResponse, ErrorBody, OAuthErrorBody } from 'hestia-protocol';
import { Hono } from 'hono';
import * as v from 'valibot';
import { type AccessEnv, bearer } from '../http/bearer.ts';
import { origin, TestServer } from '../testing.ts';
import { signedIn, TestApp, tokensOf } from './testing.ts';

let server: TestServer;
let cookie: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
});
afterEach(() => server.stop());

const codeOf = async (response: Response) => v.parse(ErrorBody, await response.json()).error.code;
const redirectOf = async (response: Response) =>
  new URL(v.parse(ApproveResponse, await response.json()).redirect);
const details = (app: TestApp, changes: Record<string, string> = {}, Cookie = cookie) =>
  server.get(`/oauth/request?${new URLSearchParams(app.request(changes))}`, { Cookie });
const count = (table: string) =>
  server.control.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n;

test('the whole way: register, approve, exchange, use', async () => {
  const logged = [spyOn(console, 'log'), spyOn(console, 'error'), spyOn(console, 'warn')];
  const app = await TestApp.register(server);
  expect(await (await details(app)).json()).toEqual({
    appName: 'Notes',
    origin: 'https://notes.example',
    domain: 'example.notes',
    scopes: ['records'],
    otherOrigins: [],
  });

  const decided = await app.decide(cookie);
  expect(decided.status).toBe(200);
  expect(decided.headers.get('Cache-Control')).toBe('no-store');
  const redirect = await redirectOf(decided);
  expect(redirect.origin + redirect.pathname).toBe('https://notes.example/');
  expect(redirect.searchParams.get('state')).toBe('state-1');

  const response = await app.exchange(redirect.searchParams.get('code') ?? '');
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const tokens = await tokensOf(response);
  expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 600, scope: 'records' });

  const { config, control } = server;
  const probe = new Hono<AccessEnv>();
  const requireBearer = bearer({ config, control, now: () => server.time });
  probe.get('/probe', requireBearer('records'), (c) => c.json(c.var.access));
  const headers = { Authorization: `Bearer ${tokens.access_token}` };
  const used = await probe.request('/probe', { headers });
  expect(used.status).toBe(200);
  expect(await used.json()).toMatchObject({ domain: 'example.notes' });

  for (const log of logged) {
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  }
});

test('approving is written to the audit log, declining is not', async () => {
  const app = await TestApp.register(server);
  await app.decide(cookie, false);
  expect(count('audit_log')).toBe(0);
  await app.decide(cookie);
  const user = server.control.query('SELECT id, org_id FROM users').get() as Record<string, string>;
  expect(
    server.control.query('SELECT at, org_id, actor_user_id, event FROM audit_log').all(),
  ).toEqual([
    { at: server.time / 1000, org_id: user.org_id, actor_user_id: user.id, event: 'app.approved' },
  ]);
});

test('unknown client or redirect address: an error page, never a redirect', async () => {
  const app = await TestApp.register(server);
  const wrong = [
    [{ client_id: 'unknown' }, 404, 'unknown_client'],
    [{ redirect_uri: 'https://evil.example/' }, 400, 'redirect_mismatch'],
    // Compared as text: no prefix, no other spelling of the same address.
    [{ redirect_uri: 'https://notes.example' }, 400, 'redirect_mismatch'],
    [{ redirect_uri: 'https://notes.example/?x' }, 400, 'redirect_mismatch'],
    [{ redirect_uri: 'https://NOTES.example/' }, 400, 'redirect_mismatch'],
  ] as const;
  for (const [changes, status, code] of wrong) {
    for (const response of [
      await details(app, changes),
      await app.decide(cookie, true, changes),
      await app.decide(cookie, false, changes),
    ]) {
      expect(response.status).toBe(status);
      expect(response.headers.has('Location')).toBe(false);
      const text = await response.text();
      expect(text).not.toContain('evil.example');
      expect(v.parse(ErrorBody, JSON.parse(text)).error.code).toBe(code);
    }
  }
  expect(count('grants')).toBe(0);
});

test('a declined request returns access_denied and the state', async () => {
  const app = await TestApp.register(server);
  const redirect = await redirectOf(await app.decide(cookie, false, { state: 'a&b=c #ü' }));
  expect(Object.fromEntries(redirect.searchParams)).toEqual({
    error: 'access_denied',
    state: 'a&b=c #ü',
    iss: origin,
  });
  expect(count('grants')).toBe(0);
  expect(server.control.query('SELECT approved_at FROM clients').get()).toEqual({
    approved_at: null,
  });
});

test('the answer carries the issuer', async () => {
  const app = await TestApp.register(server);
  const redirect = await redirectOf(await app.decide(cookie));
  const discovered = await (await server.get('/.well-known/oauth-authorization-server')).json();
  expect(redirect.searchParams.get('iss')).toBe((discovered as { issuer: string }).issuer);
});

test('only S256 is accepted', async () => {
  const app = await TestApp.register(server);
  const wrong = [
    { code_challenge_method: 'plain' },
    { code_challenge_method: '' },
    { code_challenge: '' },
    { code_challenge: 'x'.repeat(42) },
  ];
  for (const changes of wrong) {
    expect(await codeOf(await details(app, changes))).toBe('bad_request');
    expect(await codeOf(await app.decide(cookie, true, changes))).toBe('bad_request');
  }
});

test('the rest of the request is checked in both places too', async () => {
  const app = await TestApp.register(server);
  const wrong = [
    [{ response_type: 'token' }, 'bad_request'],
    [{ state: '' }, 'bad_request'],
    [{ scope: '' }, 'scope_not_allowed'],
    [{ scope: 'records proxy' }, 'scope_not_allowed'],
  ] as const;
  for (const [changes, code] of wrong) {
    expect(await codeOf(await details(app, changes))).toBe(code);
    expect(await codeOf(await app.decide(cookie, true, changes))).toBe(code);
  }
  const twice = `${new URLSearchParams(app.request())}&client_id=${app.clientId}`;
  expect(await codeOf(await server.get(`/oauth/request?${twice}`, { Cookie: cookie }))).toBe(
    'bad_request',
  );
});

test('only the signed-in person sees and decides', async () => {
  const app = await TestApp.register(server);
  for (const response of [await details(app, {}, ''), await app.decide('')]) {
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe('not_signed_in');
  }
  const Origin = app.origin;
  const body = { ...app.request(), approve: true };
  const foreign = await server.post('/oauth/approve', body, { Origin, Cookie: cookie });
  expect(foreign.status).toBe(403);
  expect(count('grants')).toBe(0);
});

test('a second origin for a domain is named as such', async () => {
  const first = await TestApp.register(server);
  const second = await TestApp.register(server, 'http://localhost:5174');
  const other = await TestApp.register(server, 'https://other.example', 'example.other');
  const originsFor = async (app: TestApp) =>
    v.parse(ApprovalDetails, await (await details(app)).json()).otherOrigins;
  // Registered alone means nothing.
  expect(await originsFor(second)).toEqual([]);
  await first.code(cookie);
  await first.code(cookie);
  expect(await originsFor(second)).toEqual(['https://notes.example']);
  expect(await originsFor(first)).toEqual([]);
  expect(await originsFor(other)).toEqual([]);
  // What it stored is still there after its access has ended.
  server.control.run('UPDATE grants SET revoked_at = 1');
  expect(await originsFor(second)).toEqual(['https://notes.example']);
});

test('an approval counts only for the other origins the person was shown', async () => {
  const first = await TestApp.register(server);
  const second = await TestApp.register(server, 'http://localhost:5174');
  const third = await TestApp.register(server, 'https://third.example');
  const changed = async (shown: string[]) => {
    const before = [count('grants'), count('codes'), count('audit_log')];
    const response = await third.decide(cookie, true, {}, shown);
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('request_changed');
    expect([count('grants'), count('codes'), count('audit_log')]).toEqual(before);
    expect(
      server.control.query('SELECT approved_at FROM clients WHERE id = ?').get(third.clientId),
    ).toEqual({ approved_at: null });
  };
  await changed(['https://notes.example']);
  // Approved while the page for the third was open.
  await first.code(cookie);
  await changed([]);
  await second.code(cookie);
  await changed(['https://notes.example']);
  await changed(['https://notes.example', 'https://evil.example']);
  const declined = await third.decide(cookie, false, {}, []);
  expect(declined.status).toBe(200);
  for (const shown of [
    ['https://notes.example', 'http://localhost:5174'],
    ['http://localhost:5174', 'https://notes.example'],
  ]) {
    expect((await third.decide(cookie, true, {}, shown)).status).toBe(200);
  }
});

test('an approval must say which other origins were shown', async () => {
  const app = await TestApp.register(server);
  const body = { ...app.request(), approve: true };
  const response = await server.post('/oauth/approve', body, { Cookie: cookie });
  expect(await codeOf(response)).toBe('bad_request');
  expect(count('grants')).toBe(0);
});

describe('discovery', () => {
  test('names the server and its limits', async () =>
    expect(await (await server.get('/.well-known/hestia')).json()).toEqual({
      service: 'hestia',
      version: server.config.version,
      mode: 'easy',
      api: '/api/v1',
      limits: {
        batchItems: 100,
        batchBytes: 4194304,
        recordBytes: 2097152,
        blobBytes: 1073741824,
        blobPartBytes: 5242880,
      },
      features: ['records', 'blobs', 'proxy', 'link'],
    }));

  test('describes OAuth (RFC 8414)', async () =>
    expect(await (await server.get('/.well-known/oauth-authorization-server')).json()).toEqual({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['records', 'blobs', 'proxy', 'link'],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    }));
});

describe('the token endpoint', () => {
  test.each([
    [{}, 'invalid_request'],
    [{ grant_type: 'password' }, 'unsupported_grant_type'],
    [{ grant_type: 'authorization_code' }, 'invalid_request'],
    [{ grant_type: 'refresh_token', client_id: 'x' }, 'invalid_request'],
    [{ grant_type: 'refresh_token', client_id: 'x', refresh_token: '' }, 'invalid_request'],
  ])('%j gives %s', async (form, error) => {
    const app = await TestApp.register(server);
    const response = await app.token(form as Record<string, string>);
    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(v.parse(OAuthErrorBody, await response.json()).error).toBe(error);
  });

  test('takes a form, each field once', async () => {
    const json = await server.post('/oauth/token', { grant_type: 'refresh_token' });
    expect(v.parse(OAuthErrorBody, await json.json()).error).toBe('invalid_request');
    const twice = await server.postRaw(
      '/oauth/token',
      'grant_type=refresh_token&client_id=a&client_id=b&refresh_token=c',
      { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    );
    expect(twice.status).toBe(400);
    expect(v.parse(OAuthErrorBody, await twice.json()).error).toBe('invalid_request');
  });
});

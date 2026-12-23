// SPDX-License-Identifier: AGPL-3.0-only

// No route of the API may show or change another organisation's, space's or domain's data. The routes come from the
// server itself, so a new one fails here until someone has said how to try it.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { SignJWT } from 'jose';
import { signingKey } from './oauth/keys.ts';
import { appOrigin, decode, signedIn, TestApp } from './oauth/testing.ts';
import { TestServer } from './testing.ts';

const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');
const names = { collection: bytes(1), id: bytes(2) };
const item = { ...names, base: 0, rev: 1, deleted: false, envelope: 1 };
/** The body of the record that nobody else may see. */
const secret = bytes(3, 100);

/**
 * How to try each route: a request that shows the owner their record, so that it would show it to a stranger, too, if
 * the route forgot to ask whose it is.
 */
const attempts: Record<string, unknown> = {
  'POST /api/v1/records/get': { records: [names] },
  // The record exists, so its owner gets a conflict with it.
  'POST /api/v1/records/batch': { items: [{ ...item, body: bytes(4, 100) }] },
};

type Route = Pick<Hono['routes'][number], 'method' | 'path'>;

/**
 * The routes under /api, whatever comes behind it. An entry for every method on a path that ends with a star is taken
 * for middleware, which looks the same: never write a route like that.
 */
function apiRoutes(routes: readonly Route[]): string[] {
  const under = routes.filter(({ path }) => /^\/api(\/|$)/.test(path));
  const real = under.filter(({ method, path }) => method !== 'ALL' || !path.endsWith('*'));
  return [...new Set(real.map(({ method, path }) => `${method} ${path}`))].sort();
}

let server: TestServer;
let cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
});
afterEach(() => server.stop());

async function send(route: string, body: unknown, withToken?: string) {
  const [method = '', path = ''] = route.split(' ');
  const headers = {
    'Content-Type': 'application/json',
    Origin: appOrigin,
    ...(withToken && { Authorization: `Bearer ${withToken}` }),
  };
  const response = await server.request(path, { method, headers, body: JSON.stringify(body) });
  return { status: response.status, text: await response.text() };
}

/** The owner's token with one claim changed. Easy Mode has a single organisation, so there is no honest way to one. */
const forge = (claim: 'org' | 'space') =>
  new SignJWT({ ...decode(token), [claim]: 'other' })
    .setProtectedHeader({ alg: 'ES256' })
    .sign(signingKey(server.control).privateKey);

const strangers: Record<string, () => Promise<string>> = {
  'another organisation': () => forge('org'),
  'another space': () => forge('space'),
  'another domain of the same person': async () => {
    const app = await TestApp.register(server, 'https://other.example', 'example.other');
    return (await app.connect(cookie)).access_token;
  },
};

test('every route of the API is tried here', () =>
  expect(apiRoutes(server.routes)).toEqual(Object.keys(attempts).sort()));

test('a new route would be noticed, however it is added', () => {
  const app = new Hono();
  const answer = () => new Response();
  app.use('/api/v1/*', (_, next) => next());
  app.get('/api/v1/a', answer).all('/api/v1/b', answer).on('PURGE', '/api/v1/c', answer);
  app.get('/api/:version/d/*', answer).get('/apiary', answer);
  app.route('/api/v1/e', new Hono().delete('/:id', answer));
  expect(apiRoutes(app.routes)).toEqual([
    'ALL /api/v1/b',
    'DELETE /api/v1/e/:id',
    'GET /api/:version/d/*',
    'GET /api/v1/a',
    'PURGE /api/v1/c',
  ]);
});

for (const [route, body] of Object.entries(attempts)) {
  test.each(Object.keys(strangers))(`${route} shows and changes nothing for %s`, async (who) => {
    await send('POST /api/v1/records/batch', { items: [{ ...item, body: secret }] }, token);
    expect((await send(route, body, token)).text).toContain(secret);
    const owned = await send('POST /api/v1/records/get', { records: [names] }, token);

    const stranger = await send(route, body, await strangers[who]?.());
    expect(stranger.status).toBe(200);
    expect(stranger.text).not.toContain(secret);
    expect(await send('POST /api/v1/records/get', { records: [names] }, token)).toEqual(owned);
  });

  test(`${route} answers nobody without a token`, async () =>
    expect((await send(route, body)).status).toBe(401));
}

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
 * the route forgot to ask whose it is (`shows` where that is not the record's body). And what a stranger gets, beside the epoch: the answer to someone who is the
 * first ever to name this record, whole, so that not even its existence or its revision shows.
 */
const attempts: Record<
  string,
  { body?: unknown; query?: string; shows?: string; stranger: object }
> = {
  'GET /api/v1/records/changes': {
    query: '?since=0',
    stranger: { records: [], next: 0, more: false, oldest: 0 },
  },
  // Of the live signal, the first event.
  'GET /api/v1/events': { shows: '"seq":1', stranger: { seq: 0 } },
  'POST /api/v1/records/get': { body: { records: [names] }, stranger: { records: [null] } },
  // The record exists, so its owner gets a conflict with it.
  'POST /api/v1/records/batch': {
    body: { items: [{ ...item, body: bytes(4, 100) }] },
    stranger: { results: [{ status: 'ok', seq: 1 }] },
  },
};

/** What runs before the routes. In the list of routes it looks like one that answers every method, so it is named here. */
const middleware = [
  // The security headers and the client's address.
  'ALL /*',
  'ALL /*',
  // CORS, and nothing for the browser's cache.
  'ALL /api/v1/*',
  'ALL /api/v1/*',
  // The token.
  'ALL /api/v1/events/*',
  // The token and the size of the request.
  'ALL /api/v1/records/*',
  'ALL /api/v1/records/*',
];

type Route = Pick<Hono['routes'][number], 'method' | 'path'>;

/** Everything that may answer under /api, whatever comes behind it, also by a pattern in its place. */
const apiRoutes = (routes: readonly Route[]): string[] =>
  routes
    .filter(({ path }) => /^\/([*:]|api(\/|$))/.test(path))
    .map(({ method, path }) => `${method} ${path}`)
    .sort();

let server: TestServer;
let cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
});
afterEach(() => server.stop());

async function send(route: string, body?: unknown, withToken?: string, query = '') {
  const [method = '', path = ''] = route.split(' ');
  const headers = {
    'Content-Type': 'application/json',
    Origin: appOrigin,
    ...(withToken && { Authorization: `Bearer ${withToken}` }),
  };
  const init = body === undefined ? {} : { body: JSON.stringify(body) };
  const response = await server.request(path + query, { method, headers, ...init });
  const isStream = response.headers.get('Content-Type') === 'text/event-stream';
  return { status: response.status, text: await (isStream ? firstEvent : text)(response) };
}

const text = (response: Response) => response.text();
/** What the first event says. The stream itself would not end. */
async function firstEvent(response: Response): Promise<string> {
  for await (const chunk of response.body ?? []) {
    return new TextDecoder().decode(chunk).replace(/^data: /, '');
  }
  return '';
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
  expect(apiRoutes(server.routes)).toEqual([...middleware, ...Object.keys(attempts)].sort()));

test('a new route would be noticed, however it is added', () => {
  const app = new Hono();
  const answer = () => new Response();
  app.use('/api/v1/*', (_, next) => next());
  app.get('/api/v1/a', answer).all('/api/v1/b', answer).on('PURGE', '/api/v1/c', answer);
  app.get('/api/:version/d/*', answer).get('/apiary', answer).get('/other/*', answer);
  // Looks exactly like the middleware above, and counts all the same.
  app.all('/api/v1/*', answer).all('/:any/v1/f', answer);
  app.route('/api/v1/e', new Hono().delete('/:id', answer));
  expect(apiRoutes(app.routes)).toEqual([
    'ALL /:any/v1/f',
    'ALL /api/v1/*',
    'ALL /api/v1/*',
    'ALL /api/v1/b',
    'DELETE /api/v1/e/:id',
    'GET /api/:version/d/*',
    'GET /api/v1/a',
    'PURGE /api/v1/c',
  ]);
});

for (const [route, { body, query, shows, stranger }] of Object.entries(attempts)) {
  test.each(Object.keys(strangers))(`${route} shows and changes nothing for %s`, async (who) => {
    await send('POST /api/v1/records/batch', { items: [{ ...item, body: secret }] }, token);
    expect((await send(route, body, token, query)).text).toContain(shows ?? secret);
    const owned = await send('POST /api/v1/records/get', { records: [names] }, token);

    const answer = await send(route, body, await strangers[who]?.(), query);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text)).toEqual({ epoch: expect.any(String), ...stranger });
    expect(await send('POST /api/v1/records/get', { records: [names] }, token)).toEqual(owned);
  });

  test(`${route} answers nobody without a token`, async () =>
    expect((await send(route, body, undefined, query)).status).toBe(401));
}

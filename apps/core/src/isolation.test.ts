// SPDX-License-Identifier: AGPL-3.0-only

// No route of the API may show or change another organisation's, space's or domain's data. The routes come from the
// server itself, so a new one fails here until someone has said how to try it.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createSession, sessionCookie } from './auth/sessions.ts';
import { appOrigin, signedIn, TestApp } from './oauth/testing.ts';
import { TestServer } from './testing.ts';

const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');
const names = { collection: bytes(1), id: bytes(2) };
const item = { ...names, base: 0, rev: 1, deleted: false, envelope: 1 };
/** The body of the record that nobody else may see. */
const secret = bytes(3, 100);

const epoch = expect.any(String);
/** Likewise, in the key envelope `key`. */
const wrapped = bytes(5);
const missing = { error: { code: 'not_found', message: expect.any(String) } };

interface Attempt {
  readonly body?: unknown;
  readonly query?: string;
  readonly shows?: string;
  /** What a stranger gets; 200 unless given. */
  readonly status?: number;
  readonly stranger: object;
}

/**
 * How to try each route: a request that shows the owner their record, so that it would show it to a stranger, too, if
 * the route forgot to ask whose it is (`shows` where that is not the record's body). And what a stranger gets: the answer to someone who is the
 * first ever to name this record, whole, so that not even its existence or its revision shows.
 */
const attempts: Record<string, Attempt> = {
  'GET /api/v1/records/changes': {
    query: '?since=0',
    stranger: { epoch, records: [], next: 0, more: false, oldest: 0 },
  },
  'GET /api/v1/envelopes': { shows: '"label":"key"', stranger: { envelopes: [] } },
  'GET /api/v1/envelopes/:label': { shows: wrapped, status: 404, stranger: missing },
  'PUT /api/v1/envelopes/:label': {
    body: { base: 0, body: bytes(6) },
    shows: wrapped,
    stranger: { status: 'ok', rev: 1 },
  },
  'DELETE /api/v1/envelopes/:label': { shows: '', status: 204, stranger: {} },
  // Of the live signal, the first event.
  'GET /api/v1/events': { shows: '"seq":1', stranger: { epoch, seq: 0 } },
  'POST /api/v1/records/get': { body: { records: [names] }, stranger: { epoch, records: [null] } },
  // The record exists, so its owner gets a conflict with it.
  'POST /api/v1/records/batch': {
    body: { items: [{ ...item, body: bytes(4, 100) }] },
    stranger: { epoch, results: [{ status: 'ok', seq: 1 }] },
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
  'ALL /api/v1/envelopes/*',
  'ALL /api/v1/envelopes/*',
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

/** Another person, whom Easy Mode has no honest way to make, with a grant for the same app. */
async function otherPerson(org: string): Promise<string> {
  server.control.run(`
    INSERT OR IGNORE INTO organisations VALUES ('other', 'other', 'active', 0);
    INSERT INTO users SELECT 'other', ${org}, 'other', opaque_record, 'member', 'active', 0
      FROM users;
    INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other';
  `);
  const session = createSession(server.control, 'other', () => server.time);
  const theirs = `${sessionCookie(server.config)}=${session}`;
  return (await (await TestApp.register(server)).connect(theirs)).access_token;
}

const strangers: Record<string, () => Promise<string>> = {
  'another organisation': () => otherPerson("'other'"),
  'another space of the same organisation': () => otherPerson('org_id'),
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

/** Whatever is missing of the owner's data. */
async function fill() {
  await send('POST /api/v1/records/batch', { items: [{ ...item, body: secret }] }, token);
  await send('PUT /api/v1/envelopes/key', { base: 0, body: wrapped }, token);
}
/** All of the owner's data. */
const owned = () =>
  Promise.all([
    send('POST /api/v1/records/get', { records: [names] }, token),
    send('GET /api/v1/envelopes/key', undefined, token),
  ]);

for (const [route, attempt] of Object.entries(attempts)) {
  const { body, query, shows = secret, status = 200, stranger } = attempt;
  const real = route.replace(':label', 'key');

  test.each(Object.keys(strangers))(`${route} shows and changes nothing for %s`, async (who) => {
    await fill();
    expect((await send(real, body, token, query)).text).toContain(shows);
    await fill();
    const before = await owned();
    expect(before.map(({ status }) => status)).toEqual([200, 200]);

    const answer = await send(real, body, await strangers[who]?.(), query);
    expect(answer.status).toBe(status);
    expect(JSON.parse(answer.text || '{}')).toEqual(stranger);
    expect(await owned()).toEqual(before);
  });

  test(`${route} answers nobody without a token`, async () =>
    expect((await send(real, body, undefined, query)).status).toBe(401));
}

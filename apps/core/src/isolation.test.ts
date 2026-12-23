// SPDX-License-Identifier: AGPL-3.0-only

// No route of the API may show or change another organisation's, space's or domain's data. The routes come from the
// server itself, so a new one fails here until someone has said how to try it.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createSession, sessionCookie } from './auth/sessions.ts';
import { appOrigin, decode, signedIn, TestApp } from './oauth/testing.ts';
import { invite, join } from './people/testing.ts';
import { cookieFrom, TestServer } from './testing.ts';

const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');
const names = { collection: bytes(1), id: bytes(2) };
const item = { ...names, base: 0, rev: 1, deleted: false, envelope: 1 };
/** The body of the record that nobody else may see. */
const secret = bytes(3, 100);

const epoch = expect.any(String);
/** Likewise, in the key envelope `key`. */
const wrapped = bytes(5);
const [done, half] = [bytes(7), bytes(8)];
/** What is in `done`. */
const file = Buffer.from('a synthetic file');
const missing = { error: { code: 'not_found', message: expect.any(String) } };

interface Attempt {
  readonly body?: unknown;
  readonly query?: string;
  readonly shows?: string;
  /** What a stranger gets; 200 unless given. */
  readonly status?: number;
  readonly stranger: object;
  /** It belongs to the person, not to one app's domain: every app they have given the right sees it. */
  readonly personal?: true;
}

/**
 * How to try each route: a request that shows the owner their record, so that it would show it to a stranger, too, if
 * the route forgot to ask whose it is (`shows` where that is not the record's body). And what a stranger gets: the answer to someone who is the
 * first ever to name this record, whole, so that not even its existence or its revision shows.
 */
const attempts: Record<string, Attempt> = {
  'GET /api/v1/link/homes': {
    shows: '"name":"diimitra"',
    stranger: { origin: expect.any(String), expiresAt: expect.any(Number), homes: [] },
    personal: true,
  },
  'GET /api/v1/proxy/targets': {
    shows: '"origin":"https://api.example.com"',
    stranger: {
      grant: expect.any(String),
      origin: expect.any(String),
      expiresAt: expect.any(Number),
      any: false,
      targets: [],
    },
  },
  // The owner has it approved, so another answer would tell.
  'POST /api/v1/proxy/targets': {
    body: { origin: 'https://api.example.com' },
    shows: '"status":"approved"',
    stranger: { status: 'waiting' },
  },
  'GET /api/v1/records/changes': {
    query: '?since=0',
    stranger: { epoch, records: [], next: 0, more: false, oldest: 0 },
  },
  // Of the owner's two other apps nothing shows, only what there is room for.
  'GET /api/v1/usage': { shows: '"bytes":', stranger: { bytes: 0, left: null } },
  'GET /api/v1/envelopes': { shows: '"label":"key"', stranger: { envelopes: [] } },
  'GET /api/v1/envelopes/:label': { shows: wrapped, status: 404, stranger: missing },
  'PUT /api/v1/envelopes/:label': {
    body: { base: 0, body: bytes(6) },
    shows: wrapped,
    stranger: { status: 'ok', rev: 1 },
  },
  'DELETE /api/v1/envelopes/:label': { shows: '', status: 204, stranger: {} },
  // The owner's own access goes on, and nobody else's is ended: the next request shows both.
  'POST /api/v1/connections/end-others': { shows: '', status: 204, stranger: {} },
  // Of the live signal, the first event.
  'GET /api/v1/events': { shows: '"seq":1', stranger: { epoch, seq: 0 } },
  // `done` is a whole blob, `half` one on its way.
  'POST /api/v1/blobs': {
    body: { id: half, size: 20 },
    shows: '"received":10',
    stranger: { received: 0 },
  },
  'PATCH /api/v1/blobs/:half': {
    body: Buffer.from('0123456789'),
    shows: '"received":20',
    status: 404,
    stranger: missing,
  },
  'POST /api/v1/blobs/:done/commit': {
    body: { sha256: new Bun.CryptoHasher('sha256').update(file).digest('base64url') },
    shows: `"size":${file.length}`,
    status: 404,
    stranger: missing,
  },
  'GET /api/v1/blobs': { shows: done, stranger: { epoch, blobs: [], more: false } },
  'GET /api/v1/blobs/:done': { shows: `${file}`, status: 404, stranger: missing },
  'DELETE /api/v1/blobs/:done': { shows: '', status: 204, stranger: {} },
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
  'ALL /api/v1/link/*',
  'ALL /api/v1/proxy/targets/*',
  'ALL /api/v1/proxy/targets/*',
  'ALL /api/v1/connections/*',
  'ALL /api/v1/usage/*',
  // The token and the size of the request.
  'ALL /api/v1/blobs/*',
  'ALL /api/v1/blobs/*',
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
  server = new TestServer({ HESTIA_GROUP: 'on' });
  cookie = await signedIn(server);
  token = (await (await register()).connect(cookie)).access_token;
});
const register = (origin?: string, domain?: string) =>
  TestApp.register(server, origin, domain, 'records blobs proxy link');
afterEach(() => server.stop());

async function send(route: string, body?: unknown, withToken?: string, query = '', offset = 10) {
  const [method = '', path = ''] = route.split(' ');
  const headers = {
    'Content-Type': 'application/json',
    'Upload-Offset': `${offset}`,
    Origin: appOrigin,
    ...(withToken && { Authorization: `Bearer ${withToken}` }),
  };
  const sent = body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body);
  const init = body === undefined ? {} : { body: sent };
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

/** Another person with a grant for the same app: invited, as people are. */
async function otherMember(): Promise<string> {
  // A sign-in of its own: one of the attempts ends all there are.
  const { secret } = await invite(server, cookieFrom(await server.signIn()));
  const theirs = cookieFrom(await join(server, secret, 'robin'));
  return (await (await register()).connect(theirs)).access_token;
}

/** The same in another organisation, which nothing makes yet. */
async function outsider(): Promise<string> {
  server.control.run(`
    INSERT INTO organisations VALUES ('other', 'other', 'active', 0);
    INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at)
      SELECT 'other', 'other', 'other', opaque_record, 'member', 'active', 0 FROM users;
    INSERT INTO spaces SELECT 'other', org_id, 'other' FROM users WHERE id = 'other';
  `);
  const session = createSession(server.control, 'other', () => server.time);
  const theirs = `${sessionCookie(server.config)}=${session}`;
  return (await (await register()).connect(theirs)).access_token;
}

const strangers: Record<string, () => Promise<string>> = {
  'another organisation': outsider,
  'another space of the same organisation': otherMember,
  'another domain of the same person': async () => {
    const app = await register('https://other.example', 'example.other');
    // Likewise.
    const again = cookieFrom(await server.signIn());
    return (await app.connect(again)).access_token;
  },
};

test('every route of the API is tried here', () =>
  expect(apiRoutes(server.routes)).toEqual(
    [...middleware, ...Object.keys(attempts).map((r) => r.replace(/:done|:half/, ':id'))].sort(),
  ));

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
  server.control.run(
    "INSERT OR IGNORE INTO homes SELECT 'home', id, 'diimitra', NULL, NULL, x'00', 0 FROM users WHERE username = 'chris'",
  );
  server.control.run(
    "INSERT OR IGNORE INTO proxy_targets SELECT id, 'example.notes', 'https://api.example.com', 0, 0 FROM users WHERE username = 'chris'",
  );
  await send('POST /api/v1/records/batch', { items: [{ ...item, body: secret }] }, token);
  await send('PUT /api/v1/envelopes/key', { base: 0, body: wrapped }, token);
  for (const id of [done, half]) {
    const size = id === done ? file.length : 20;
    await send('POST /api/v1/blobs', { id, size }, token);
    await send(
      `PATCH /api/v1/blobs/${id}`,
      id === done ? file : file.subarray(0, 10),
      token,
      '',
      0,
    );
  }
  await send(`POST /api/v1/blobs/${done}/commit`, attempts[commitRoute]?.body, token);
}
const commitRoute = 'POST /api/v1/blobs/:done/commit';
/** All of the owner's data. */
const owned = () =>
  Promise.all([
    send('POST /api/v1/records/get', { records: [names] }, token),
    send('GET /api/v1/envelopes/key', undefined, token),
    send(`GET /api/v1/blobs/${done}`, undefined, token),
    send('POST /api/v1/blobs', { id: half, size: 20 }, token),
    send('GET /api/v1/proxy/targets', undefined, token),
  ]);

for (const [route, attempt] of Object.entries(attempts)) {
  const { body, query, shows = secret, status = 200, stranger, personal } = attempt;
  const real = route.replace(':label', 'key').replace(':done', done).replace(':half', half);

  const who = Object.keys(strangers).filter((who) => !(personal && who.includes('domain')));
  test.each(who)(`${route} shows and changes nothing for %s`, async (who) => {
    await fill();
    expect((await send(real, body, token, query)).text).toContain(shows);
    await fill();
    const before = await owned();
    expect(before.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);

    const answer = await send(real, body, await strangers[who]?.(), query);
    expect(answer.status).toBe(status);
    expect(JSON.parse(answer.text || '{}')).toEqual(stranger);
    expect(await owned()).toEqual(before);
  });

  test(`${route} answers nobody without a token`, async () =>
    expect((await send(real, body, undefined, query)).status).toBe(401));
}

/** Sends the headers at once and the body only when told to. */
function sendSlowly(route: string, body: unknown, withToken: string) {
  const [method = '', path = ''] = route.split(' ');
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body));
  let finish = () => {};
  const answer = server.request(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': `${bytes.length}`,
      'Upload-Offset': '10',
      Authorization: `Bearer ${withToken}`,
    },
    body: new ReadableStream({
      start(controller) {
        finish = () => {
          controller.enqueue(bytes);
          controller.close();
        };
      },
    }),
  });
  return { answer, finish: () => finish() };
}

// Whoever has a lost device could otherwise begin requests in stock, and finish them once it is signed out.
const withBody = Object.entries(attempts).filter(([, { body }]) => body !== undefined);
test.each(withBody)(
  '%s does nothing if the access ends before the body is there',
  async (route) => {
    await fill();
    const real = route.replace(':label', 'key').replace(':done', done).replace(':half', half);
    const lost = (await (await register()).connect(cookie)).access_token;
    const before = await owned();
    const { answer, finish } = sendSlowly(real, attempts[route]?.body, lost);
    await Bun.sleep(5);
    const { grant } = decode(lost);
    server.control.query('UPDATE grants SET revoked_at = 1 WHERE id = ?').run(String(grant));
    finish();
    expect((await answer).status).toBe(401);
    expect(await owned()).toEqual(before);
  },
);

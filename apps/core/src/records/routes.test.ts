// SPDX-License-Identifier: AGPL-3.0-only

// Carries over Chatsundere's apps/sync-service/tests/push.test.ts (commit 0fab153). Where Hestia differs:
// - A revoked token is a revoked grant here: http/bearer.test.ts.
// - Of several items, one could succeed and another conflict. Here a batch is written whole or not at all.
// - Its collections with files are ordinary ones here: the server knows no collections.
// - `since` above the newest was an error. Here it is an empty page: after a restore the epoch tells the device.
// - Later: limits on the number of requests.
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import {
  answerBytes,
  BatchResponse,
  ErrorBody,
  GetResponse,
  HeadsResponse,
  type WriteItem,
} from 'hestia-protocol';
import { SignJWT } from 'jose';
import * as v from 'valibot';
import { signingKey } from '../oauth/keys.ts';
import { appOrigin, decode, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

const MiB = 1024 * 1024;
const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');
const item = (n: number, changes: Record<string, unknown> = {}) =>
  ({
    collection: bytes(1),
    id: bytes(n),
    base: 0,
    rev: 1,
    deleted: false,
    envelope: 1,
    body: bytes(n, 100),
    ...changes,
  }) as WriteItem;
const ref = (n: number) => ({ collection: bytes(1), id: bytes(n) });

let server: TestServer;
let cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
});
afterEach(() => {
  // Also when a test has failed half way, or the next one's log would stay silent.
  mock.restore();
  server.stop();
});

const post = (path: string, body: unknown, withToken = token) =>
  server.post(`/api/v1/records/${path}`, body, {
    Authorization: `Bearer ${withToken}`,
    Origin: appOrigin,
  });
const batch = (items: unknown[], withToken = token) => post('batch', { items }, withToken);
const get = async (n: number, withToken = token) => {
  const response = await post('get', { records: [ref(n)] }, withToken);
  expect(response.status).toBe(200);
  return v.parse(GetResponse, await response.json()).records[0];
};
const resultsOf = async (response: Response) =>
  v.parse(BatchResponse, await response.json()).results;

async function refused(response: Response, status: number, code: string) {
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe(code);
  expect(response.status).toBe(status);
}

test('a record goes there and back', async () => {
  const written = await batch([item(1)]);
  expect(written.status).toBe(200);
  expect(written.headers.get('Access-Control-Allow-Origin')).toBe(appOrigin);
  const answer = v.parse(BatchResponse, await written.json());
  expect(answer.results).toEqual([{ status: 'ok', seq: 1 }]);
  const { org } = decode(token);
  const stored = server.tenants.use(`${org}`, (db) =>
    db.query<{ epoch: string }, []>('SELECT epoch FROM meta').get(),
  );
  expect(answer.epoch).toBe(stored?.epoch ?? '');

  const read = await post('get', { records: [ref(2), ref(1)] });
  expect(read.status).toBe(200);
  const { base: _, ...sent } = item(1);
  expect(await read.json()).toEqual({
    epoch: answer.epoch,
    records: [null, { ...sent, seq: 1 }],
  });
});

test('a conflict answers 409, with one result per item', async () => {
  await batch([item(2)]);
  const response = await batch([item(1), item(2)]);
  expect(response.status).toBe(409);
  expect(await resultsOf(response)).toMatchObject([
    { status: 'not_written' },
    { status: 'conflict', current: { id: bytes(2), rev: 1 } },
  ]);
  expect(await get(1)).toBeNull();
});

test('conflicts too large for one answer are refused, and nothing is written', async () => {
  const large = { body: bytes(5, 2 * MiB) };
  const many = Array.from({ length: answerBytes / (2 * MiB) + 1 }, (_, i) => i + 1);
  for (const n of many) await batch([item(n, large)]);
  // Tiny writes, each of which would bring back its large record.
  const writes = [...many, 100].map((n) => item(n));
  await refused(await batch(writes), 413, 'answer_too_large');
  expect(await get(100)).toBeNull();
  expect((await get(1))?.body).toBe(large.body);
  // One conflict less, and they fit.
  const answer = await batch(writes.slice(1));
  expect(answer.status).toBe(409);
  expect(await resultsOf(answer)).toHaveLength(many.length);
});

test('of two writes at the same moment one wins', async () => {
  const both = await Promise.all([batch([item(1)]), batch([item(1)])]);
  expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
});

test('the day a deletion came is counted in UTC', async () => {
  const day = () =>
    server.tenants.use(`${decode(token).org}`, (db) =>
      db.query<{ received_day: number }, []>('SELECT received_day FROM records').get(),
    )?.received_day;
  // A token of that evening, since the one from noon has ended by then.
  server.time = Date.parse('2037-03-02T23:59:59.999Z');
  const app = await TestApp.register(server, appOrigin, 'example.days');
  const late = (await app.connect(cookie)).access_token;
  await batch([item(1, { deleted: true })], late);
  expect(day()).toBe(Date.parse('2037-03-02T00:00:00Z') / 86_400_000);
  server.time += 1;
  await batch([item(1, { base: 1, rev: 2, deleted: true })], late);
  expect(day()).toBe(Date.parse('2037-03-03T00:00:00Z') / 86_400_000);
});

describe('whose data it is comes from the token', () => {
  test('without a token nothing is answered', async () => {
    for (const path of ['batch', 'get']) {
      await refused(await server.post(`/api/v1/records/${path}`), 401, 'token_missing');
    }
  });

  test('another domain of the same person sees nothing', async () => {
    await batch([item(1)]);
    const app = await TestApp.register(server, 'https://other.example', 'example.other');
    const other = (await app.connect(cookie)).access_token;
    expect(await get(1, other)).toBeNull();
    const written = await batch([item(1, { body: bytes(9) })], other);
    expect(await resultsOf(written)).toEqual([{ status: 'ok', seq: 1 }]);
    expect((await get(1))?.body).toBe(bytes(1, 100));
  });

  test.each(['org', 'space'])('another %s sees nothing', async (claim) => {
    await batch([item(1)]);
    const other = await new SignJWT({ ...decode(token), [claim]: 'other' })
      .setProtectedHeader({ alg: 'ES256' })
      .sign(signingKey(server.control).privateKey);
    expect(await get(1, other)).toBeNull();
    const written = await batch([item(1)], other);
    expect(await resultsOf(written)).toEqual([{ status: 'ok', seq: 1 }]);
  });

  test.each(['space', 'domain', 'org', 'orgId', 'seq', '__proto__', 'constructor'])(
    'the field %s is refused at every level',
    async (field) => {
      // As text, since an object literal would take __proto__ for something else.
      const extra = (value: unknown) =>
        JSON.stringify(value).replace('"X":0', `${JSON.stringify(field)}:"other"`);
      const send = (path: string, value: unknown) =>
        server.postRaw(`/api/v1/records/${path}`, extra(value), {
          Authorization: `Bearer ${token}`,
        });
      await refused(await send('batch', { items: [item(1)], X: 0 }), 400, 'unknown_field');
      await refused(await send('batch', { items: [item(1, { X: 0 })] }), 400, 'unknown_field');
      await refused(await send('get', { records: [ref(1)], X: 0 }), 400, 'unknown_field');
      await refused(await send('get', { records: [{ ...ref(1), X: 0 }] }), 400, 'unknown_field');
      expect(await get(1)).toBeNull();
    },
  );
});

describe('the change feed', () => {
  const changes = (query: string, withToken = token) =>
    server.get(`/api/v1/records/changes${query}`, {
      Authorization: `Bearer ${withToken}`,
      Origin: appOrigin,
    });

  test('gives what has changed, with the epoch, with or without the bodies', async () => {
    const { epoch } = v.parse(BatchResponse, await (await batch([item(1), item(2)])).json());
    const { base: _, ...sent } = item(2);
    const response = await changes('?since=1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      epoch,
      records: [{ ...sent, seq: 2 }],
      next: 2,
      more: false,
      oldest: 0,
    });
    const heads = v.parse(HeadsResponse, await (await changes('?since=1&bodies=false')).json());
    expect(heads.records).toEqual([{ ...ref(2), rev: 1, seq: 2, deleted: false }]);
  });

  test('refuses anything else in the address', async () => {
    for (const query of [
      '',
      '?since=',
      '?since=-1',
      '?since=1.5',
      '?since=9007199254740993',
      '?since=0&since=1',
      '?since=0&bodies=no',
      '?since=0&space=other',
    ]) {
      await refused(await changes(query), 400, 'bad_request');
    }
  });
});

test('mode each answers 200, whatever happens to the single items', async () => {
  await batch([item(1)]);
  const response = await post('batch', { items: [item(1), item(2)], mode: 'each' });
  expect(response.status).toBe(200);
  expect(await resultsOf(response)).toMatchObject([
    { status: 'conflict' },
    { status: 'ok', seq: 2 },
  ]);
  await refused(await post('batch', { items: [item(3)], mode: 'some' }), 400, 'bad_request');
});

describe('what is refused', () => {
  test('a rev that is not above its base', async () => {
    await batch([item(1, { rev: 3 })]);
    for (const rev of [3, 2]) {
      await refused(await batch([item(1, { base: 3, rev })]), 400, 'bad_revision');
    }
    expect((await get(1))?.rev).toBe(3);
  });

  test('the same record twice in one batch', async () => {
    const twice = [item(1), item(2), item(1, { base: 1, rev: 2 })];
    await refused(await batch(twice), 400, 'duplicate_record');
    expect(await get(1)).toBeNull();
    const elsewhere = [item(1), item(1, { collection: bytes(2) })];
    expect((await batch(elsewhere)).status).toBe(200);
  });

  test('no items, and more than 100', async () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => item(i));
    await refused(await batch([]), 400, 'bad_request');
    await refused(await batch(some(101)), 400, 'too_many_items');
    expect((await batch(some(100))).status).toBe(200);
    const refs = some(100).map(({ collection, id }) => ({ collection, id }));
    await refused(await post('get', { records: [] }), 400, 'bad_request');
    await refused(await post('get', { records: [...refs, ref(1)] }), 400, 'too_many_items');
    expect((await post('get', { records: refs })).status).toBe(200);
  });

  test('a record over 2 MiB', async () => {
    const body = (length: number) => ({ body: bytes(5, length) });
    await refused(await batch([item(1, body(2 * MiB + 1))]), 413, 'record_too_large');
    expect((await batch([item(1, body(2 * MiB))])).status).toBe(200);
  });

  test('a batch over 4 MiB', async () => {
    const two = [1, 2].map((n) => item(n, { body: bytes(n, 2 * MiB) }));
    const more = [...two, item(3, { body: bytes(3, 1) })];
    await refused(await batch(more), 413, 'batch_too_large');
    expect(await get(1)).toBeNull();
    expect((await batch(two)).status).toBe(200);
  });

  test('collections and IDs that are not 16 bytes', async () => {
    for (const field of ['collection', 'id']) {
      for (const wrong of [bytes(1, 15), bytes(1, 17), '', `${bytes(1)}==`, 7, null]) {
        await refused(await batch([item(1, { [field]: wrong })]), 400, 'bad_request');
        const records = [{ ...ref(1), [field]: wrong }];
        await refused(await post('get', { records }), 400, 'bad_request');
      }
    }
  });

  test('what is no JSON, and what misses a field', async () => {
    const headers = { Authorization: `Bearer ${token}` };
    for (const text of ['{not json', '', 'null', '[]', '{}']) {
      const response = await server.postRaw('/api/v1/records/batch', text, headers);
      await refused(response, 400, 'bad_request');
    }
    for (const field of Object.keys(item(1))) {
      await refused(await batch([item(1, { [field]: undefined })]), 400, 'bad_request');
    }
  });

  test('a request over 6 MiB, without reading it to its end', async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Far beyond the limit, so that a server that reads on is noticed.
        if (sent === 64 * MiB) return controller.close();
        sent += MiB;
        controller.enqueue(new Uint8Array(MiB).fill(0x20));
      },
    });
    const response = await server.request('/api/v1/records/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    await refused(response, 413, 'too_large');
    expect(sent).toBeLessThan(10 * MiB);
  });
});

test('content never reaches the log', async () => {
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    spyOn(console, level).mockImplementation(() => {}),
  );
  const marker = 'MARKERmarkerMARKERmark';
  const marked = item(1, {
    collection: marker.slice(0, 21).concat('A'),
    body: marker.slice(0, 20),
  });
  await batch([marked]);
  await batch([marked]);
  await batch([{ ...marked, [marker]: 1 }]);
  await batch([{ ...marked, rev: 0 }]);
  await post('get', { records: [{ collection: marked.collection, id: marked.id }] });
  expect(logs.every((log) => log.mock.calls.length === 0)).toBe(true);

  // An unexpected failure is logged, but not what was being written.
  server.tenants.use(`${decode(token).org}`, (db) => db.run('DROP TABLE records'));
  expect((await batch([marked])).status).toBe(500);
  const logged = logs.flatMap((log) => log.mock.calls.map((call) => Bun.inspect(call)));
  expect(logged).toHaveLength(1);
  expect(logged.join()).not.toContain('MARKER');
  expect(logged.join()).not.toContain(marked.id);
});

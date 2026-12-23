// SPDX-License-Identifier: AGPL-3.0-only

// Carries over what applies of Chatsundere's apps/sync-service/tests/blob-routes.test.ts and blob-store.test.ts (commit
// 0fab153). Where Hestia differs: a blob comes in parts and is committed at the end, it lies in a file instead of S3,
// and quotas come later.
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BlobInfo, BlobProgress, BlobsResponse, blobPartBytes, ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

const MiB = 1024 * 1024;
const idOf = (fill: number) => Buffer.alloc(16, fill).toString('base64url');
const id = idOf(1);
/** Bytes that differ from place to place, so that swapped parts show. */
const content = (length: number) =>
  Buffer.from(Uint8Array.from({ length }, (_, i) => (i * 31) >> 3));
const sha256 = (bytes: Uint8Array) =>
  new Bun.CryptoHasher('sha256').update(bytes).digest('base64url');

let server: TestServer;
let cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  token = await access();
});
afterEach(() => {
  mock.restore();
  server.stop();
});

const access = async (origin = appOrigin, domain = 'example.notes', scope = 'records blobs') =>
  (await (await TestApp.register(server, origin, domain, scope)).connect(cookie)).access_token;

const call = (method: string, path: string, body?: unknown, headers = {}, withToken = token) =>
  server.request(`/api/v1/blobs${path}`, {
    method,
    headers: { Authorization: `Bearer ${withToken}`, Origin: appOrigin, ...headers },
    ...(body !== undefined && {
      body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
    }),
  });
const start = (size: number, blob = id, withToken = token) =>
  call('POST', '', { id: blob, size }, {}, withToken);
const add = (offset: number | string, part: Uint8Array, blob = id, withToken = token) =>
  call('PATCH', `/${blob}`, part, { 'Upload-Offset': `${offset}` }, withToken);
const commit = (bytes: Uint8Array, blob = id, withToken = token) =>
  call('POST', `/${blob}/commit`, { sha256: sha256(bytes) }, {}, withToken);
const get = (blob = id, headers = {}, withToken = token) =>
  call('GET', `/${blob}`, undefined, headers, withToken);
const list = async (query = '') => v.parse(BlobsResponse, await (await call('GET', query)).json());
const received = async (response: Response) => {
  expect(response.status).toBe(200);
  return v.parse(BlobProgress, await response.json()).received;
};
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());

async function upload(bytes: Uint8Array, blob = id, withToken = token): Promise<BlobInfo> {
  await start(bytes.length, blob, withToken);
  for (let at = 0; at < bytes.length; at += 4 * MiB) {
    await add(at, bytes.subarray(at, at + 4 * MiB), blob, withToken);
  }
  const response = await commit(bytes, blob, withToken);
  expect(response.status).toBe(200);
  return v.parse(BlobInfo, await response.json());
}

async function refused(response: Response, status: number, code: string) {
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe(code);
  expect(response.status).toBe(status);
}

/** The files that exist, without their folders' names. */
function files(kind: 'blobs' | 'uploads'): string[] {
  const org = join(server.dir, 'orgs', readdirSync(join(server.dir, 'orgs'))[0] ?? '');
  const root = join(org, kind);
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap((folder) =>
    readdirSync(join(root, folder)).map((name) => join(root, folder, name)),
  );
}

describe('an upload', () => {
  test('parts add up to the blob', async () => {
    const bytes = content(9 * MiB + 5);
    expect(await received(await start(bytes.length))).toBe(0);
    expect(await received(await add(0, bytes.subarray(0, 4 * MiB)))).toBe(4 * MiB);
    expect(await received(await start(bytes.length))).toBe(4 * MiB);
    await add(4 * MiB, bytes.subarray(4 * MiB, 8 * MiB));
    await add(8 * MiB, bytes.subarray(8 * MiB));
    const day = Date.parse('2037-03-02T00:00:00Z') / 86_400_000;
    const done = await commit(bytes);
    expect(await done.json()).toEqual({ id, size: bytes.length, day });
    const answer = await get();
    expect(answer.headers.get('ETag')).toBe(`"${sha256(bytes)}"`);
    expect(answer.headers.get('Content-Length')).toBe(`${bytes.length}`);
    expect(answer.headers.get('Cache-Control')).toBe('no-store');
    expect((await bytesOf(answer)).equals(bytes)).toBe(true);
    expect([files('blobs').length, files('uploads').length]).toEqual([1, 0]);
  });

  test('goes on after a restart', async () => {
    const bytes = content(100);
    await start(100);
    await add(0, bytes.subarray(0, 60));
    server.restart();
    expect(await received(await start(100))).toBe(60);
    await add(60, bytes.subarray(60));
    expect((await commit(bytes)).status).toBe(200);
  });

  test('two parts for the same offset at once: one is written', async () => {
    const [one, two] = [Buffer.alloc(50, 1), Buffer.alloc(50, 2)];
    await start(100);
    const answers = await Promise.all([add(0, one), add(0, two)]);
    // Which of the two comes first is open.
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    await add(50, two);
    const written = answers[0]?.status === 200 ? one : two;
    expect((await commit(Buffer.concat([written, two]))).status).toBe(200);
  });

  test('a part at another offset says where to go on', async () => {
    await start(100);
    await add(0, content(40));
    for (const offset of [0, 39, 41])
      await refused(await add(offset, content(1)), 409, 'wrong_offset');
    expect(await received(await start(100))).toBe(40);
  });

  test('more bytes than announced are refused', async () => {
    await start(100);
    await refused(await add(0, content(101)), 413, 'too_large');
    expect(await received(await start(100))).toBe(0);
  });

  test('cannot be completed too early', async () => {
    await start(100);
    await refused(await commit(content(100)), 409, 'incomplete');
    await add(0, content(99));
    await refused(await commit(content(100)), 409, 'incomplete');
  });

  test('a wrong checksum leaves neither blob nor upload', async () => {
    await start(100);
    await add(0, content(100));
    await refused(await commit(content(99)), 409, 'wrong_checksum');
    await refused(await commit(content(100)), 404, 'not_found');
    expect([...files('blobs'), ...files('uploads')]).toEqual([]);
    expect(await received(await start(100))).toBe(0);
  });

  test('ends after 24 hours', async () => {
    await start(100);
    await add(0, content(60));
    server.time += 86_400_000;
    // The first request afterwards needs a token of that day.
    token = await access();
    expect(await received(await start(100))).toBe(60);
    server.time += 1;
    expect(await received(await start(100))).toBe(0);
    expect(files('uploads')).toEqual([]);
  });

  test('without having been started it is unknown', async () => {
    await refused(await add(0, content(1)), 404, 'not_found');
    await refused(await commit(content(1)), 404, 'not_found');
  });
});

describe('what is already there', () => {
  test('the same commit again gives the same answer, a day later as well', async () => {
    const first = await upload(content(100));
    server.time += 86_400_000;
    token = await access();
    const again = await commit(content(100));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
  });

  test('a completed blob cannot be replaced', async () => {
    await upload(content(100));
    await refused(await start(100), 409, 'blob_exists');
    await refused(await add(100, content(1)), 404, 'not_found');
    await refused(await commit(content(99)), 409, 'blob_exists');
    expect((await bytesOf(await get())).equals(content(100))).toBe(true);
  });

  test('an upload cannot change its size', async () => {
    await start(100);
    await refused(await start(101), 409, 'blob_exists');
  });
});

describe('a download', () => {
  const bytes = content(3000);
  test.each([
    ['bytes=100-199', 100, 200],
    ['bytes=2900-', 2900, 3000],
    ['bytes=2900-9999', 2900, 3000],
    ['bytes=-10', 2990, 3000],
    ['bytes=-9999', 0, 3000],
    ['bytes=0-0', 0, 1],
  ])('%s gives exactly these', async (Range, from, to) => {
    await upload(bytes);
    const answer = await get(id, { Range });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('Content-Range')).toBe(`bytes ${from}-${to - 1}/3000`);
    expect(answer.headers.get('Content-Length')).toBe(`${to - from}`);
    expect((await bytesOf(answer)).equals(bytes.subarray(from, to))).toBe(true);
  });

  test.each(['bytes=3000-', 'bytes=3000-3001', 'bytes=-0'])('%s is outside', async (Range) => {
    await upload(bytes);
    const answer = await get(id, { Range });
    expect(answer.headers.get('Content-Range')).toBe('bytes */3000');
    await refused(answer, 416, 'wrong_range');
  });

  test.each(['bytes=1-2,5-6', 'bytes=5-1', 'bytes=-', 'lines=1-2', 'bytes=a-b'])(
    '%s gives the whole',
    async (Range) => {
      await upload(bytes);
      const answer = await get(id, { Range });
      expect(answer.status).toBe(200);
      expect((await bytesOf(answer)).length).toBe(3000);
    },
  );

  test('of an unknown blob, or one still on its way, finds nothing', async () => {
    await refused(await get(), 404, 'not_found');
    await start(10);
    await add(0, content(10));
    await refused(await get(), 404, 'not_found');
  });

  test('a file that is missing goes to the log, without its name', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    await upload(content(10));
    rmSync(files('blobs')[0] ?? '');
    await refused(await get(), 404, 'not_found');
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain(id);
  });
});

test('deleting removes the file, an upload as well, and may be repeated', async () => {
  await upload(content(10));
  await start(10, idOf(2));
  await add(0, content(5), idOf(2));
  for (const blob of [id, idOf(2), id]) {
    expect((await call('DELETE', `/${blob}`)).status).toBe(204);
  }
  await refused(await get(), 404, 'not_found');
  expect([...files('blobs'), ...files('uploads')]).toEqual([]);
  // The ID is free again.
  await upload(content(20));
});

describe('the list', () => {
  test('has size and day, in the order of the IDs', async () => {
    expect((await list()).blobs).toEqual([]);
    await upload(content(10), idOf(0xf0));
    server.time += 86_400_000;
    token = await access();
    await upload(content(20), idOf(2));
    await start(10, idOf(3));
    const { blobs, more } = await list();
    const day = Date.parse('2037-03-02T00:00:00Z') / 86_400_000;
    expect(more).toBe(false);
    expect(blobs).toEqual([
      { id: idOf(2), size: 20, day: day + 1 },
      { id: idOf(0xf0), size: 10, day },
    ]);
    expect((await list(`?after=${idOf(2)}`)).blobs.map((blob) => blob.id)).toEqual([idOf(0xf0)]);
  });

  test('comes in pages of 1,000', async () => {
    await upload(content(1));
    const orgId = readdirSync(join(server.dir, 'orgs'))[0] ?? '';
    server.tenants.use(orgId, (db) => {
      db.run(`WITH RECURSIVE n(i) AS (SELECT 256 UNION ALL SELECT i + 1 FROM n WHERE i < 1256)
        INSERT INTO blobs SELECT space, domain, unhex(printf('%032x', i)), size, sha256, day
        FROM blobs, n`);
    });
    const first = await list();
    expect([first.blobs.length, first.more]).toEqual([1000, true]);
    const second = await list(`?after=${first.blobs.at(-1)?.id}`);
    expect([second.blobs.length, second.more]).toEqual([2, false]);
  });
});

describe('at the start', () => {
  test('files without a row are removed, the others stay', async () => {
    await upload(content(10));
    await start(10, idOf(2));
    await add(0, content(5), idOf(2));
    // As after a crash between moving the file and writing the row, and between removing the row and the file.
    for (const kind of ['blobs', 'uploads'] as const) {
      writeFileSync(join(files(kind)[0] ?? '', '..', '0123'), 'x');
      expect(files(kind)).toHaveLength(2);
    }
    server.restart();
    expect([files('blobs').length, files('uploads').length]).toEqual([1, 1]);
    expect((await get()).status).toBe(200);
    expect(await received(await start(10, idOf(2)))).toBe(5);
  });
});

describe('whose blobs they are comes from the token', () => {
  test('the same ID in two domains is two blobs', async () => {
    const other = await access('https://other.example', 'example.other');
    await upload(content(10));
    await refused(await get(id, {}, other), 404, 'not_found');
    await upload(content(20), id, other);
    expect((await bytesOf(await get())).length).toBe(10);
    expect((await bytesOf(await get(id, {}, other))).length).toBe(20);
  });

  test('without the scope `blobs` nothing is possible', async () => {
    const records = await access('https://plain.example', 'example.plain', 'records');
    for (const answer of [await start(1, id, records), await get(id, {}, records)]) {
      expect(answer.status).toBe(403);
    }
  });
});

describe('what a request may look like', () => {
  test.each<object>([
    { id, size: 0 },
    { id, size: 1.5 },
    { id: 'short', size: 1 },
    { id: `${id.slice(0, -1)}_`, size: 1 },
    { id },
  ])('%j is refused', async (body) => refused(await call('POST', '', body), 400, 'bad_request'));

  test('unknown fields are refused', async () =>
    refused(await call('POST', '', { id, size: 1, space: 'other' }), 400, 'unknown_field'));

  test.each(['', '-1', '1.5', 'x'])('the offset %j is refused', async (offset) => {
    await start(10);
    await refused(await add(offset, content(1)), 400, 'bad_request');
  });

  test('an ID that leads elsewhere is refused', async () => {
    for (const bad of ['..%2F..%2Fdata.sqlite', 'x', `${id}A`]) {
      expect((await call('GET', `/${bad}`)).status).toBe(400);
      expect((await call('DELETE', `/${bad}`)).status).toBe(400);
    }
  });

  test('an empty part and one above 5 MiB are refused', async () => {
    await start(6 * MiB);
    await refused(await add(0, new Uint8Array()), 400, 'bad_request');
    await refused(await add(0, content(blobPartBytes + 1)), 413, 'too_large');
    expect(await received(await add(0, content(blobPartBytes)))).toBe(blobPartBytes);
  });

  test('a blob above what the server takes is refused before it is sent', async () => {
    server.stop();
    server = new TestServer({ HESTIA_MAX_BLOB_BYTES: '100' });
    cookie = await signedIn(server);
    token = await access();
    await refused(await start(101), 413, 'too_large');
    expect(await received(await start(100))).toBe(0);
  });
});

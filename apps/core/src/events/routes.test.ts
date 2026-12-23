// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { WriteItem } from 'hestia-protocol';
import { appOrigin, decode, signedIn, TestApp } from '../oauth/testing.ts';
import { endGrant } from '../oauth/tokens.ts';
import { TestServer } from '../testing.ts';
import { streamsPerPerson } from './signals.ts';

const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');
const item = (n: number, changes: Partial<WriteItem> = {}): WriteItem => ({
  collection: bytes(1),
  id: bytes(n),
  base: 0,
  rev: 1,
  deleted: false,
  envelope: 1,
  body: bytes(n, 100),
  ...changes,
});

let server: TestServer;
let cookie: string;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
});
afterEach(() => server.stop());

const authorised = (withToken: string) => ({
  Authorization: `Bearer ${withToken}`,
  Origin: appOrigin,
});
const write = (items: WriteItem[], withToken = token) =>
  server.post('/api/v1/records/batch', { items }, authorised(withToken));
async function listen(withToken = token) {
  const response = await server.get('/api/v1/events', authorised(withToken));
  expect(response.status).toBe(200);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  return {
    response,
    /** The next piece as text, null at the end. */
    next: async () => {
      const { value } = await reader.read();
      return value ? new TextDecoder().decode(value) : null;
    },
    cancel: () => reader.cancel(),
  };
}
const seqOf = (text: string | null) => JSON.parse(text?.replace('data: ', '') ?? '{}').seq;

test('says at once where the feed stands', async () => {
  await write([item(1), item(2)]);
  const { response, next } = await listen();
  expect(response.headers.get('Content-Type')).toBe('text/event-stream');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const changes = await server.get('/api/v1/records/changes?since=0', authorised(token));
  const { epoch } = (await changes.json()) as { epoch: string };
  // Nothing else is in it: neither what was written nor by whom.
  expect(await next()).toBe(`data: {"epoch":"${epoch}","seq":2}\n\n`);
});

test('a write reaches every listener of the same space and domain, and no other', async () => {
  const other = await TestApp.register(server, 'https://other.example', 'example.other');
  const stranger = await listen((await other.connect(cookie)).access_token);
  const listeners = [await listen(), await listen()];
  for (const { next } of [...listeners, stranger]) expect(seqOf(await next())).toBe(0);
  await write([item(1), item(2)]);
  for (const { next } of listeners) expect(seqOf(await next())).toBe(2);
  // The next thing the stranger hears is that the line is still open.
  server.signals.tick();
  expect(await stranger.next()).toBe(':\n\n');
});

test('a refused batch is no signal', async () => {
  await write([item(1)]);
  const { next } = await listen();
  await next();
  expect((await write([item(1), item(2)])).status).toBe(409);
  server.signals.tick();
  expect(await next()).toBe(':\n\n');
});

test('whoever reads slowly gets the latest state, not a growing queue', async () => {
  const { next } = await listen();
  for (let n = 1; n <= 100; n++) await write([item(n)]);
  let pieces = 0;
  let seq = 0;
  for (; seq < 100; pieces++) seq = seqOf(await next());
  expect(pieces).toBeLessThan(50);
});

test('the stream ends with its token', async () => {
  const { next } = await listen();
  await next();
  server.time += 599_000;
  server.signals.tick();
  expect(await next()).toBe(':\n\n');
  server.time += 1000;
  server.signals.tick();
  expect(await next()).toBeNull();
});

test('an app that was removed hears of nothing more', async () => {
  const { next } = await listen();
  await next();
  const second = (await (await TestApp.register(server)).connect(cookie)).access_token;
  endGrant(server.control, String(decode(token).grant), Math.floor(server.time / 1000));
  await write([item(1)], second);
  expect(await next()).toBeNull();
});

test('one more than allowed ends the oldest, but nobody else’s', async () => {
  const other = await TestApp.register(server, 'https://other.example', 'example.other');
  const stranger = await listen((await other.connect(cookie)).access_token);
  await stranger.next();
  const streams = [];
  for (let n = 0; n <= streamsPerPerson; n++) streams.push(await listen());
  for (const { next } of streams) await next();
  server.signals.tick();
  const heard = await Promise.all([...streams, stranger].map(({ next }) => next()));
  expect(heard).toEqual([null, ...Array(streamsPerPerson + 1).fill(':\n\n')]);
});

test('who has gone is forgotten, and at the end nobody is left waiting', async () => {
  const gone = await listen();
  const { next } = await listen();
  await next();
  await gone.cancel();
  expect(server.signals.size).toBe(1);
  server.signals.close();
  expect(await next()).toBeNull();
  expect(server.signals.size).toBe(0);
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Core } from 'hestia-link/src/core.ts';
import { Relay } from 'hestia-link/src/relay.ts';
import {
  Relay as Kind,
  linkLimits,
  packRelay,
  relayReady,
  writeEnrolmentCode,
} from 'hestia-protocol';
import { EnrolError, enrol, Line } from './line.ts';
import { type LinkEntry, Store } from './store.ts';
import { App, bytesOf, noise, service } from './testing.ts';

const homeId = randomBytes(16).toString('base64url');
const quick = { firstPause: 20, longestPause: 80, silence: 60_000 };

let core: Core & { known: boolean };
let relay: Relay;
let hestia: ReturnType<typeof serve>;
let local: ReturnType<typeof service>;
let folder: string;
let store: Store;
let link: LinkEntry;
let lines: Line[];
let dials: number;

const serve = (port = 0) =>
  Bun.serve({
    port,
    fetch: (request, server) => {
      dials++;
      return relay.fetch(request, server);
    },
    websocket: relay.websocket,
  });
beforeEach(() => {
  dials = 0;
  core = {
    known: true,
    app: async () => ({
      origin: 'https://app.example',
      expiresAt: 2 ** 40,
      homes: [{ id: homeId, name: 'diimitra', online: true }],
    }),
    home: async () => (core.known ? { id: homeId } : null),
  };
  relay = new Relay(core);
  hestia = serve();
  local = service();
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
  store = new Store(folder);
  link = {
    id: randomBytes(16).toString('base64url'),
    name: 'Notes',
    key: randomBytes(32).toString('base64url'),
    services: ['s'],
    targets: [],
  };
  store.update({
    services: [{ id: 's', name: 'Synthetic', address: local.url, classes: [] }],
    links: [link],
  });
  lines = [];
});
afterEach(async () => {
  for (const line of lines) line.stop();
  await hestia.stop(true);
  local.stop();
  rmSync(folder, { recursive: true });
});

const home = () => ({
  server: `http://127.0.0.1:${hestia.port}`,
  id: homeId,
  name: 'diimitra',
  credential: 'synthetic',
});
function start(times: ConstructorParameters<typeof Line>[2] = quick): Line {
  const line = new Line(store, noise, times);
  lines.push(line);
  return line;
}
async function until(done: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (done()) return;
    await Bun.sleep(20);
  }
  throw new Error('It never happened');
}

/** An app that comes through the relay. */
async function connect(): Promise<App> {
  const socket = new WebSocket(`ws://127.0.0.1:${hestia.port}/api/v1/link/connect`);
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => socket.send(JSON.stringify({ token: 't', home: homeId }));
  const app = await new Promise<App>((resolve, reject) => {
    socket.onclose = ({ code }) => reject(new Error(`closed with ${code}`));
    socket.onmessage = ({ data }) => {
      if (data !== relayReady) return;
      resolve(new App(link, bytesOf(homeId), (message) => socket.send(new Uint8Array(message))));
    };
  });
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') app.receive(new Uint8Array(data));
  };
  socket.onclose = () => app.closed();
  await app.until(() => app.mux !== undefined);
  return app;
}

test('an app reaches a service through the relay, as soon as there is a home', async () => {
  const line = start();
  expect(line.state).toBe('none');
  store.update({ home: home() });
  await until(() => line.state === 'online');
  const app = await connect();
  await app.request(1, { path: '/hello' });
  expect((await app.answer(1)).text).toContain('/hello');
  expect(line.usageOf(link.id)).toMatchObject({ connections: 1 });
  expect(line.usageOf(link.id)?.bytes).toBeGreaterThan(1000);

  store.update({ links: [] });
  await app.until(() => app.ended);
  expect(line.usageOf(link.id)).toBeUndefined();
});

test('comes back after Hestia was away', async () => {
  store.update({ home: home() });
  const line = start();
  await until(() => line.state === 'online');
  const app = await connect();
  const { port } = hestia;
  await hestia.stop(true);
  await app.until(() => app.ended);
  await until(() => line.state === 'offline');
  await Bun.sleep(100);
  relay = new Relay(core);
  hestia = serve(port);
  await until(() => line.state === 'online');
  const again = await connect();
  await again.request(1, {});
  expect((await again.answer(1)).status).toBe(200);
});

test('waits longer from time to time, up to a limit', async () => {
  store.update({ home: home() });
  relay = { fetch: () => new Response(null, { status: 502 }), websocket: relay.websocket } as never;
  start({ firstPause: 40, longestPause: 160, silence: 60_000 });
  await Bun.sleep(1000);
  // Without growing it would be 25 and more, without a limit about 5.
  expect(dials).toBeGreaterThan(6);
  expect(dials).toBeLessThan(17);
});

test('takes a silent line for a dead one', async () => {
  store.update({ home: home() });
  const line = start({ ...quick, silence: 150 });
  await until(() => line.state === 'online');
  const before = dials;
  await until(() => dials > before);
  await until(() => line.state === 'online');
  // A sign of life is enough.
  const stop = setInterval(() => relay.tick(), 40);
  const calm = dials;
  await Bun.sleep(400);
  clearInterval(stop);
  expect(dials).toBeLessThanOrEqual(calm + 1);
});

test('stops asking once the home link was removed, and starts with a new one', async () => {
  core.known = false;
  store.update({ home: home() });
  const line = start();
  await until(() => line.state === 'refused');
  await Bun.sleep(200);
  expect(dials).toBe(1);
  core.known = true;
  store.update({ home: { ...home(), credential: 'another' } });
  await until(() => line.state === 'online');
});

test('gives way to a copy of itself and says so', async () => {
  store.update({ home: home() });
  const line = start();
  await until(() => line.state === 'online');
  const copy = start();
  await until(() => line.state === 'replaced');
  await Bun.sleep(100);
  expect(copy.state).toBe('online');
  expect(dials).toBe(2);
});

test('a locked store has no line until somebody enters the password', async () => {
  store.update({ home: home() });
  await store.setPassword('synthetic correct horse');
  await store.askAfterRestart('synthetic correct horse', true);
  store = new Store(folder);
  const line = start();
  expect(line.state).toBe('locked');
  await store.unlock('synthetic correct horse');
  await until(() => line.state === 'online');
});

describe('setting up', () => {
  const answering = (response: () => Response) =>
    Bun.serve({ port: 0, fetch: (request) => request.json().then(response) });

  test('trades the code for a credential', async () => {
    const server = answering(() => Response.json({ id: homeId, name: 'x', credential: 'c' }));
    const address = `http://127.0.0.1:${server.port}`;
    const code = writeEnrolmentCode({ server: address, secret: 'synthetic' });
    expect(await enrol(`${code.slice(0, 20)}\n ${code.slice(20)}`)).toEqual({
      server: address,
      id: homeId,
      name: 'x',
      credential: 'c',
    });
    await server.stop(true);
  });

  test('says what is wrong', async () => {
    const attempt = (code: string) =>
      enrol(code).then(
        () => 'worked',
        (error) => (error instanceof EnrolError ? error.message : `other: ${error}`),
      );
    const at = (server: string) => attempt(writeEnrolmentCode({ server, secret: 's' }));
    expect(await attempt('hestia-link:1.AAAA')).toContain('not a code for a home link');
    expect(await at('http://hestia.example')).toContain('without https');
    expect(await at('http://127.0.0.1:1')).toContain('cannot be reached');
    for (const [status, text] of [
      [410, 'too old'],
      [429, 'Wait a minute'],
      [200, 'not as a Hestia'],
      [404, 'not as a Hestia'],
    ] as const) {
      const server = answering(() => new Response('{}', { status }));
      expect(await at(`http://127.0.0.1:${server.port}`)).toContain(text);
      await server.stop(true);
    }
  });
});

/** A server that lets the program in and then says what a proper relay never would. */
async function hostile(
  says: (socket: Bun.ServerWebSocket<undefined>) => void,
  hears: (message: Uint8Array) => void,
) {
  await hestia.stop(true);
  hestia = Bun.serve<undefined>({
    port: 0,
    fetch: (request, server) => {
      dials++;
      return server.upgrade(request) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(socket, message) {
        if (typeof message !== 'string') return hears(new Uint8Array(message));
        socket.send(relayReady);
        says(socket);
      },
    },
  }) as never;
}

test('nonsense from the server ends the line, not the program', async () => {
  let first = true;
  await hostile(
    (socket) => {
      if (first) socket.send(new Uint8Array([1, 2, 3]));
      first = false;
    },
    () => {},
  );
  store.update({ home: home() });
  const line = start();
  await until(() => dials > 1 && line.state === 'online');
});

test('the server cannot open more connections than a relay would', async () => {
  const closed: number[] = [];
  let line: Bun.ServerWebSocket<undefined> | undefined;
  await hostile(
    (socket) => {
      line = socket;
      for (let n = 0; n < 1000; n++) socket.send(packRelay(Kind.OPENED, n));
    },
    (message) => {
      if (message[0] === Kind.CLOSED) closed.push(new DataView(message.buffer).getUint32(1));
    },
  );
  store.update({ home: home() });
  start();
  await until(() => closed.length === 1000 - linkLimits.apps);
  expect(Math.min(...closed)).toBe(linkLimits.apps);
  // One that has gone makes room for the next.
  line?.send(packRelay(Kind.CLOSED, 0));
  line?.send(packRelay(Kind.OPENED, 1000));
  line?.send(packRelay(Kind.OPENED, 1001));
  await until(() => closed.includes(1001));
  expect(closed).not.toContain(1000);
});

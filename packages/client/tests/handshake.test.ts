// SPDX-License-Identifier: Apache-2.0

// The beginning of a connection, where a relay or a slow worker can be in the way. The socket is played, so that each
// thing happens at the moment meant; the encryption is real.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { loadNoise } from 'hestia-noise';
import { linkPrologue, RelayClose, relayReady } from 'hestia-protocol';
import { HestiaError } from '../src/index.ts';
import { LinkConnection, linkTimes, type Opening } from '../src/link/connection.ts';
import { fetchOf } from '../src/link/fetch.ts';

const usual = { ...linkTimes, WebSocket: globalThis.WebSocket };
const secret = {
  homeId: new Uint8Array(16).fill(1),
  linkId: new Uint8Array(16).fill(2),
  key: new Uint8Array(32).fill(3),
};
const tokens = { accessToken: 'synthetic', expiresAt: Date.now() + 3_600_000 };
const real = new Worker(new URL('./worker.ts', import.meta.url));
const silent = new Worker(
  URL.createObjectURL(new Blob(['onmessage = () => {}'], { type: 'text/javascript' })),
);

let sockets: Played[] = [];
let onAsked: (socket: Played) => void;
let onHello: (socket: Played, answer: ArrayBuffer) => void;

class Played {
  static readonly OPEN = 1;
  readyState = 1;
  binaryType = '';
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    sockets.push(this);
    setTimeout(() => this.onopen?.());
  }
  send(message: string | Uint8Array) {
    if (typeof message === 'string') setTimeout(() => onAsked(this));
    else void this.#greet(message);
  }
  close(code = 1000) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  async #greet(hello: Uint8Array) {
    const home = (await loadNoise()).responder(
      secret.key,
      linkPrologue(secret.homeId, secret.linkId),
    );
    home.read(hello.slice(16));
    onHello(this, home.write().slice().buffer);
  }
}

beforeEach(() => {
  globalThis.WebSocket = Played as unknown as typeof WebSocket;
  Object.assign(linkTimes, usual);
  sockets = [];
  onAsked = (socket) => socket.onmessage?.({ data: relayReady });
  onHello = (socket, data) => socket.onmessage?.({ data });
});
afterAll(() => {
  globalThis.WebSocket = usual.WebSocket;
  Object.assign(linkTimes, usual);
  real.terminate();
  silent.terminate();
});

const open = (worker: Opening['worker'] = () => real) =>
  LinkConnection.open({
    url: 'wss://relay.example',
    home: 'home',
    secret,
    worker,
    access: async () => tokens as never,
    renew: async () => tokens as never,
    onEnd() {},
  });
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => 'worked',
    (error) => (error instanceof HestiaError ? error.code : `other: ${error}`),
  );

test('works like this', async () => {
  const connection = await open();
  expect(connection.usable).toBe(true);
  connection.end();
});

test('a home that hangs up before it was greeted has not refused the link', async () => {
  onAsked = (socket) => {
    socket.onmessage?.({ data: relayReady });
    socket.close(1000);
  };
  expect(await outcome(open())).toBe('unreachable');
});

test('nor has one that hangs up after its answer', async () => {
  onHello = (socket, data) => {
    socket.onmessage?.({ data });
    socket.close(1000);
  };
  expect(await outcome(open())).toBe('unreachable');
});

test('one that hangs up instead of an answer has', async () => {
  onHello = (socket) => socket.close(1000);
  expect(await outcome(open())).toBe('not_linked');
  onHello = (socket) => socket.close(RelayClose.offline);
  expect(await outcome(open())).toBe('home_offline');
});

test('a line that is closing is not handed out', async () => {
  onHello = (socket, data) => {
    socket.onmessage?.({ data });
    socket.readyState = 2;
  };
  expect(await outcome(open())).toBe('unreachable');
});

test('what comes before the answer is looked at does not pile up', async () => {
  onHello = (socket, data) => {
    socket.onmessage?.({ data });
    for (let i = 0; i < 100; i++) socket.onmessage?.({ data: new ArrayBuffer(100) });
    expect(socket.readyState).toBe(3);
  };
  expect(await outcome(open())).toBe('unreachable');
});

test('nobody at home waits while the worker gets ready', async () => {
  linkTimes.worker = 100;
  expect(await outcome(open(() => silent))).toBe('unreachable');
  expect(sockets).toEqual([]);
});

test('a fault of the worker reaches the app as every other', async () => {
  linkTimes.worker = 100;
  const service = { id: 's', name: 'S', url: 'https://aa.home.invalid' };
  const missing = () => Promise.reject(new Error('no worker today'));
  for (const worker of [() => silent, missing]) {
    const error = await fetchOf(service, () => open(worker))(service.url).catch((error) => error);
    expect(error).toBeInstanceOf(TypeError);
    expect(error.cause).toMatchObject({ name: 'HestiaError', code: 'unreachable' });
  }
});

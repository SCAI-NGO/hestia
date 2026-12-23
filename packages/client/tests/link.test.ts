// SPDX-License-Identifier: Apache-2.0

// The whole way: this SDK, the real server with its relay, the real program for home, and a service with made-up
// answers. The three programs (AGPL) are for the tests only; this folder is never shipped.
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endGrant } from 'hestia-core/src/oauth/tokens.ts';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { coreAt } from 'hestia-link/src/core.ts';
import { Relay } from 'hestia-link/src/relay.ts';
import { Frame, fromBase64Url, NewHomeResponse, writeLinkCode } from 'hestia-protocol';
import { enrol, Line } from 'hestia-sidecar/src/line.ts';
import { type LinkEntry, Store } from 'hestia-sidecar/src/store.ts';
import { noise, service as startService } from 'hestia-sidecar/src/testing.ts';
import * as v from 'valibot';
import { HestiaError, type Service } from '../src/index.ts';
import { LinkConnection, linkTimes } from '../src/link/connection.ts';
import { Device, passphrase } from './device.ts';

const usual = { ...linkTimes };
const service = { id: 's', name: 'Ollama', classes: ['llm::ollama', 'llm::openai'] };
/** Must never be seen between the two ends. */
const markers = ['marker-key', 'marker-path', 'marker-header', 'marker-body', 'marker-answer'];

type Side = 'app' | 'home';
let core: TestServer;
let relay: Relay;
let hestia: ReturnType<typeof serve>;
let local: ReturnType<typeof startService>;
let folder: string;
let store: Store;
let line: Line;
let homeId: string;
let link: LinkEntry;
let cookie: string;
let device: Device;
/** What a relay that means no good makes of each message. */
let tamper: (side: Side, message: Buffer) => Buffer[];
let passed: { side: Side; message: Buffer }[];
let opened: number;

function serve() {
  const { websocket } = relay;
  return Bun.serve({
    port: 0,
    fetch(request, server) {
      if (new URL(request.url).pathname.endsWith('/link/connect')) {
        opened++;
        return relay.fetch(request, server);
      }
      return core.request(new URL(request.url).pathname, request as RequestInit);
    },
    websocket: {
      ...websocket,
      message(socket, message) {
        if (typeof message === 'string') return websocket.message(socket, message);
        const side = socket.data.kind;
        passed.push({ side, message: Buffer.from(message) });
        for (const instead of tamper(side, message)) websocket.message(socket, instead);
      },
    },
  });
}

beforeEach(async () => {
  tamper = (_, message) => [message];
  passed = [];
  opened = 0;
  relay = new Relay({
    app: (token) => coreAt(address()).app(token),
    home: (token) => coreAt(address()).home(token),
  });
  hestia = serve();
  core = new TestServer({ HESTIA_PUBLIC_URL: address() });
  core.time = Date.now();
  local = startService();
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
  store = new Store(folder);
  cookie = cookieFrom(await core.setUp());
  const added = await core.post('/auth/homes', { name: 'diimitra' }, { Cookie: cookie });
  const { id, code } = v.parse(NewHomeResponse, await added.json());
  homeId = id;
  link = newLink();
  store.update({
    services: [
      { ...service, address: local.url },
      { id: 'mcp', name: 'Tools', address: `${local.url}/v1`, classes: ['mcp::streamable-http'] },
    ],
    links: [link],
    home: await enrol(code),
  });
  line = new Line(store, noise, { firstPause: 20, longestPause: 50 });
  device = await Device.connect(core, cookie, address(), 'records link');
  await device.hestia.vault.create(passphrase);
  await until(() => line.state === 'online');
});
afterEach(async () => {
  setSystemTime();
  Object.assign(linkTimes, usual);
  device.hestia.vault.lock();
  line.stop();
  local.stop();
  await hestia.stop(true);
  // What is still being answered.
  await Bun.sleep(20);
  core.stop();
  rmSync(folder, { recursive: true });
});

const address = () => `http://localhost:${hestia.port}`;
const newLink = (): LinkEntry => ({
  id: randomBytes(16).toString('base64url'),
  name: 'Notes',
  key: randomBytes(32).toString('base64url'),
  services: ['s', 'mcp'],
  targets: [],
});
const codeFor = ({ id, key }: LinkEntry) => {
  const [home, linkId, secret] = [homeId, id, key].map((part) => fromBase64Url(part));
  if (!home || !linkId || !secret) throw new Error('not base64url');
  return writeLinkCode({ homeId: home, linkId, key: secret });
};
async function until(done: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (done()) return;
    await Bun.sleep(20);
  }
  throw new Error('It never happened');
}
async function linked(at = device): Promise<Service> {
  if (at === device) await at.hestia.link.add(codeFor(link));
  const [found] = await at.hestia.services(['llm::ollama']);
  if (!found) throw new Error('no service');
  return found;
}
/** The code of what a fetch throws, which has to be a TypeError. */
const causeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'worked',
    (error) =>
      error instanceof TypeError && error.cause instanceof HestiaError
        ? error.cause.code
        : `other: ${error}`,
  );

describe('linking', () => {
  test('a code links the app on all devices of the person', async () => {
    const { link: links, vault } = device.hestia;
    expect(await links.homes()).toEqual([
      { id: homeId, name: 'diimitra', online: true, linked: false },
    ]);
    expect(await device.hestia.services()).toEqual([]);
    // As it comes out of a terminal.
    const code = codeFor(link);
    const home = await links.add(` ${code.slice(0, 40)}\n${code.slice(40)} `);
    expect(home).toEqual({ id: homeId, name: 'diimitra', online: true, linked: true });

    const other = await Device.connect(core, cookie, address(), 'records link');
    await other.hestia.vault.join((await vault.createDeviceCode({ passphrase })).code, passphrase);
    const found = await linked(other);
    expect(await (await found.fetch(`${found.url}/hello`)).json()).toMatchObject({
      path: '/hello',
    });

    await other.hestia.link.remove(homeId);
    expect(await links.homes()).toMatchObject([{ linked: false }]);
    other.hestia.vault.lock();
  });

  test('the app does not find the link among its records', async () => {
    await device.hestia.link.add(codeFor(link));
    const all = await device.hestia.records.changes({ since: 0 });
    expect(all.records).toEqual([]);
    expect((await device.hestia.records.changes({ since: 0, bodies: false })).records).toEqual([]);
    expect(all.next).toBeGreaterThan(0);
    const stored = JSON.stringify(await device.raw.records.changes({ since: 0 }));
    expect(stored).not.toContain(link.key);
    expect(
      JSON.stringify([...device.store.entries]) + device.calls.map(({ init }) => init.body).join(),
    ).not.toContain(link.key);
  });

  test('a wrong code says what is wrong with it, and leaves nothing behind', async () => {
    const added = await core.post('/auth/homes', { name: 'attic' }, { Cookie: cookie });
    const { code } = v.parse(NewHomeResponse, await added.json());
    const attempt = (text: string) =>
      device.hestia.link.add(text).then(
        () => 'worked',
        (error) => `${error.code}: ${error.message}`,
      );
    expect(await attempt(code)).toBe(
      'bad_code: This is the code for the program at home. The app needs the one from "Link an app" there.',
    );
    expect(await attempt('nonsense')).toContain('bad_code: This is not a code');
    expect(await attempt(codeFor(link).slice(0, -4))).toContain('bad_code: This is not a code');
    expect(await attempt(codeFor(newLink()))).toContain('bad_code: This link was deleted at home');
    expect(await attempt(codeFor({ ...link, key: newLink().key }))).toContain('bad_code');
    homeId = randomBytes(16).toString('base64url');
    expect(await attempt(codeFor(link))).toContain('bad_code: This code belongs to a home');
    expect(await device.hestia.services()).toEqual([]);
  });

  test('services come by class, and never with their address', async () => {
    await device.hestia.link.add(codeFor(link));
    const names = async (classes?: string[]) =>
      (await device.hestia.services(classes)).map(({ name }) => name);
    expect(await names()).toEqual(['Ollama', 'Tools']);
    expect(await names(['llm::openai'])).toEqual(['Ollama']);
    expect(await names(['mcp::streamable-http', 'llm::openai'])).toEqual(['Ollama', 'Tools']);
    expect(await names(['llm::mistral'])).toEqual([]);
    const all = await device.hestia.services();
    expect(JSON.stringify(all)).not.toContain('127.0.0.1');
    expect(new Set(all.map(({ url }) => url)).size).toBe(2);
  });

  test('without the right `link`, or with the vault locked, there is none', async () => {
    const other = await Device.connect(core, cookie, address(), 'records');
    await other.hestia.vault.join(
      (await device.hestia.vault.createDeviceCode({ passphrase })).code,
      passphrase,
    );
    expect(other.hestia.link.homes()).rejects.toMatchObject({ code: 'refused' });
    const found = await linked();
    device.hestia.vault.lock();
    expect(await causeOf(found.fetch(found.url))).toBe('locked');
    expect(device.hestia.services()).rejects.toMatchObject({ code: 'locked' });
  });

  test('the name of the SDK’s own collection is taken', async () => {
    const { createHestia } = await import('../src/index.ts');
    const options = { server: address(), app: { name: 'N', domain: 'example.n' } };
    expect(() =>
      createHestia({ ...options, scopes: ['records'], collections: ['hestia.links'] }),
    ).toThrow(HestiaError);
  });
});

describe('fetch', () => {
  test('gives and takes what the standard one does', async () => {
    const { fetch, url } = await linked();
    const response = await fetch(new URL('/v1/chat?x=1', url), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Authorization: 'Bearer synthetic' },
      body: 'Grüße',
    });
    expect(response).toBeInstanceOf(Response);
    expect(response.url).toBe(`${url}/v1/chat?x=1`);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ path: '/v1/chat', body: 'Grüße' });
    expect(local.seen[0]).toMatchObject({
      method: 'POST',
      url: '/v1/chat?x=1',
      headers: { authorization: 'Bearer synthetic', 'content-type': 'text/plain' },
    });

    const form = new FormData();
    form.set('file', new Blob(['synthetic']), 'a.wav');
    await fetch(new Request(`${url}/upload`, { method: 'POST', body: form }));
    expect(local.seen[1]?.headers['content-type']).toStartWith('multipart/form-data; boundary=');
    expect(new TextDecoder().decode(local.seen[1]?.body)).toContain('a.wav');
    expect(opened).toBe(3); // The home, the trial of the code, and one for everything since.
  });

  test('204 has no body, HEAD neither', async () => {
    const { fetch, url } = await linked();
    const empty = await fetch(`${url}/empty`);
    expect([empty.status, empty.body]).toEqual([204, null]);
    expect(await (await fetch(url, { method: 'HEAD' })).text()).toBe('');
  });

  test('follows a redirect within the service, and gives back any other', async () => {
    const { fetch, url } = await linked();
    const elsewhere = await fetch(`${url}/redirect`);
    expect(elsewhere.status).toBe(302);
    expect(elsewhere.headers.get('Location')).toBe('http://10.0.0.1/');
    expect(await causeOf(fetch(`${url}/redirect`, { redirect: 'error' }))).toBe('refused');

    const post = { method: 'POST', body: 'synthetic' };
    const moved = await fetch(`${url}/moved/307`, post);
    expect(await moved.json()).toEqual({ path: '/there', body: 'synthetic' });
    expect(moved.url).toBe(`${url}/there`);
    expect(await (await fetch(`${url}/moved/303`, post)).json()).toEqual({
      path: '/there',
      body: '',
    });
    expect((await fetch(`${url}/moved/307`, { redirect: 'manual' })).status).toBe(307);
    expect(await causeOf(fetch(`${url}/round`))).toBe('refused');
  });

  test('streams, and stops the service when the app has enough', async () => {
    const { fetch, url } = await linked();
    const stop = new AbortController();
    const response = await fetch(`${url}/ticks`, { signal: stop.signal });
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader?.read())?.value).toBe('tick 0\n');
    expect((await reader?.read())?.value).toBe('tick 1\n');
    stop.abort();
    expect(reader?.read()).rejects.toMatchObject({ name: 'AbortError' });
    await until(() => local.seen[0]?.ended === true);

    const second = (await fetch(`${url}/ticks`)).body?.getReader();
    await second?.read();
    await second?.cancel();
    await until(() => local.seen[1]?.ended === true);
  });

  test('is given up before the answer, with the reason of the app', async () => {
    const { fetch, url } = await linked();
    const stop = new AbortController();
    const waiting = fetch(`${url}/never`, { signal: stop.signal });
    await until(() => local.seen.length === 1);
    stop.abort(new Error('enough'));
    expect(waiting).rejects.toThrow('enough');
    await until(() => local.seen[0]?.ended === true);
    expect(fetch(url, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetch(`${url}/never`, { signal: AbortSignal.timeout(50) })).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });

  test('100 MB come whole, a reader that stops holds the service back, others go on', async () => {
    const { fetch, url } = await linked();
    const stopped = (await fetch(`${url}/big`)).body?.getReader();
    await stopped?.read();
    const whole = await (await fetch(`${url}/big`)).arrayBuffer();
    expect(whole.byteLength).toBe(1600 * 65_536);
    expect(local.seen[0]?.sent).toBeLessThan(200);
    const all = Array.from({ length: 30 }, (_, n) => fetch(`${url}/n${n}`).then((r) => r.json()));
    expect(await Promise.all(all)).toHaveLength(30);
    await stopped?.cancel();
  });

  test('says why there is no answer', async () => {
    const { fetch, url } = await linked();
    const body = new Uint8Array(64 * 1024 * 1024 + 1);
    expect(await causeOf(fetch(url, { method: 'POST', body }))).toBe('too_large');
    expect(await causeOf(fetch('https://api.example/v1'))).toBe('refused');
    expect(await causeOf(fetch(`${url}/..%2fx`))).toBe('refused');
    store.update({
      services: store.content.services.map((one) => ({ ...one, address: 'http://127.0.0.1:1' })),
    });
    expect(await causeOf(fetch(url))).toBe('unreachable');
    store.update({ links: [{ ...link, services: ['mcp'] }] });
    expect(await causeOf(fetch(url))).toBe('not_linked');
    store.update({ links: [] });
    await Bun.sleep(50);
    expect(await causeOf(fetch(url))).toBe('not_linked');
    line.stop();
    await Bun.sleep(50);
    expect(await causeOf(fetch(url))).toBe('home_offline');
  });
});

describe('a WebSocket', () => {
  const heard = (socket: WebSocket) => {
    const events: string[] = [];
    for (const type of ['open', 'message', 'error', 'close'] as const) {
      socket.addEventListener(type, (event) => {
        const { data, code, reason, wasClean } = event as MessageEvent & CloseEvent;
        events.push([type, data, code, reason, wasClean].filter((x) => x !== undefined).join(' '));
      });
    }
    return events;
  };

  test('passes for the standard one', async () => {
    const { WebSocket, url } = await linked();
    const socket = new WebSocket(`${url.replace('https', 'wss')}/socket`, ['synthetic.v1']);
    expect(socket).toBeInstanceOf(EventTarget);
    expect([WebSocket.OPEN, socket.CONNECTING, socket.readyState]).toEqual([1, 0, 0]);
    expect(socket.binaryType).toBe('blob');
    expect(() => socket.send('early')).toThrow('not open');
    const events = heard(socket);
    await until(() => events.length === 1);
    expect([socket.readyState, socket.protocol]).toEqual([1, 'synthetic.v1']);

    socket.send('Grüße');
    socket.binaryType = 'arraybuffer';
    const big = new Uint8Array(randomBytes(3_000_000));
    socket.send(big.subarray(1));
    expect(socket.bufferedAmount).toBeGreaterThan(2_000_000);
    const second = new Promise<ArrayBuffer>((resolve) => {
      socket.onmessage = ({ data }) => typeof data !== 'string' && resolve(data);
    });
    expect(Buffer.from(await second).equals(big.subarray(1))).toBe(true);
    expect(socket.bufferedAmount).toBe(0);
    socket.onmessage = null;
    socket.binaryType = 'blob';
    const third = new Promise<Blob>((resolve) => {
      socket.onmessage = ({ data }) => resolve(data);
    });
    socket.send(new Blob(['a blob']));
    expect(await (await third).text()).toBe('a blob');

    expect(() => socket.close(1001)).toThrow('code');
    socket.close(3005, 'enough');
    expect(socket.readyState).toBe(2);
    await until(() => socket.readyState === 3);
    expect(events[0]).toBe('open');
    expect(events[1]).toBe('message Grüße');
    expect(events.at(-1)).toBe('close 3005 enough true');
    expect(local.sockets).toEqual(['3005 enough']);
  });

  test('closed by the service, refused, or cut off', async () => {
    const { WebSocket, url } = await linked();
    const one = new WebSocket(`${url}/socket`);
    const events = heard(one);
    one.onopen = () => one.send('bye');
    await until(() => one.readyState === 3);
    expect(events.at(-1)).toBe('close 4001 as asked true');

    const refused = heard(new WebSocket(`${url}/plain`));
    await until(() => refused.length === 2);
    expect(refused).toEqual(['error', 'close 1006  false']);

    const cut = new WebSocket(`${url}/socket`);
    const ended = heard(cut);
    await until(() => ended.length === 1);
    store.update({ links: [] });
    await until(() => ended.length > 1);
    expect(ended).toEqual(['open', 'close 1006  false']);
    expect(() => new WebSocket('wss://api.example')).toThrow();
    expect(() => new WebSocket(`${url}/socket`, ['a', 'a'])).toThrow('twice');
  });
});

describe('the connection', () => {
  test('is there only while it is needed', async () => {
    linkTimes.idle = 60;
    const { fetch, url } = await linked();
    await until(() => line.usageOf(link.id)?.connections === 0);
    const running = (await fetch(`${url}/ticks`)).body?.getReader();
    await running?.read();
    await Bun.sleep(150);
    expect(line.usageOf(link.id)?.connections).toBe(1);
    await running?.cancel();
    await until(() => line.usageOf(link.id)?.connections === 0);
    expect((await fetch(url)).status).toBe(200);
  });

  test.each(['lock', 'signOut'])('ends with %s, and what runs fails', async (how) => {
    const { fetch, url } = await linked();
    const reader = (await fetch(`${url}/ticks`)).body?.getReader();
    await reader?.read();
    if (how === 'lock') device.hestia.vault.lock();
    else await device.hestia.signOut();
    const rest = (async () => {
      while (!(await reader?.read())?.done);
    })();
    expect(await causeOf(rest)).toBe('unreachable');
    await until(() => local.seen[0]?.ended === true);
    expect(await causeOf(fetch(url))).toBe(how === 'lock' ? 'locked' : 'signed_out');
  });

  const later = (minutes: number) => {
    core.time += minutes * 60_000;
    setSystemTime(new Date(core.time));
  };

  test('is a new one after a sleep, which no timer has noticed', async () => {
    const { fetch, url } = await linked();
    await fetch(url);
    const before = opened;
    later(50);
    expect((await fetch(url)).status).toBe(200);
    expect(opened).toBe(before + 1);
  });

  test('is of no use once the other side has said goodbye, even before the browser says so', () => {
    const sent: unknown[] = [];
    const socket = { readyState: 1, send: (data: unknown) => sent.push(data), close() {} };
    const channel = { seal: (plain: Uint8Array) => plain, open: () => channel, free() {} };
    const connection = new LinkConnection(
      socket as unknown as WebSocket,
      { finish: () => channel } as never,
      { expiresAt: Date.now() + 1e6 } as never,
      { onEnd() {} } as never,
    );
    connection.mux.post(Frame.SERVICES, 1);
    expect([connection.usable, sent.length]).toEqual([true, 1]);
    socket.readyState = 2;
    connection.mux.post(Frame.SERVICES, 2);
    expect([connection.usable, sent.length]).toEqual([false, 1]);
    connection.end();
  });

  test('is replaced after an hour, and what runs may finish', async () => {
    const { fetch, url } = await linked();
    const running = (await fetch(`${url}/ticks`)).body?.getReader();
    await running?.read();
    const before = opened;
    later(61);
    relay.tick();
    await Bun.sleep(50);
    expect((await fetch(url)).status).toBe(200);
    expect(opened).toBe(before + 1);
    expect((await running?.read())?.done).toBe(false);
    expect(line.usageOf(link.id)?.connections).toBe(2);
    await running?.cancel();
    await until(() => line.usageOf(link.id)?.connections === 1);
  });

  test('hands the relay a fresh token in time', async () => {
    const { fetch, url } = await linked();
    const tokens = [...device.store.entries].find(([key]) => key.startsWith('tokens:'));
    expect(tokens).toBeDefined();
    // Ten minutes less half of one: the renewal comes a second after opening.
    linkTimes.renewal = 599_500;
    device.hestia.vault.lock();
    await device.hestia.vault.unlock({ passphrase });
    const reader = (await fetch(`${url}/ticks`)).body?.getReader();
    await reader?.read();
    await Bun.sleep(1300);
    await relay.check();
    expect((await reader?.read())?.done).toBe(false);
    await reader?.cancel();
  });

  test('ends within one check when the app is removed on Hestia’s page', async () => {
    const { fetch, url } = await linked();
    const reader = (await fetch(`${url}/ticks`)).body?.getReader();
    await reader?.read();
    const grant = core.control.query<{ id: string }, []>('SELECT id FROM grants').get();
    endGrant(core.control, grant?.id ?? '', Math.floor(core.time / 1000));
    await relay.check();
    const rest = (async () => {
      while (!(await reader?.read())?.done);
    })();
    expect(await causeOf(rest)).toBe('unreachable');
    await until(() => local.seen[0]?.ended === true);
  });

  test('of a lost device ends when another one signs it out, and does not come back', async () => {
    await linked();
    const lost = await Device.connect(core, cookie, address(), 'records link');
    const { code } = await device.hestia.vault.createDeviceCode({ passphrase });
    await lost.hestia.vault.join(code, passphrase);
    const { fetch, url } = await linked(lost);
    const reader = (await fetch(`${url}/ticks`)).body?.getReader();
    await reader?.read();
    await device.hestia.vault.removeOtherDevices({ passphrase });
    await relay.check();
    const rest = (async () => {
      while (!(await reader?.read())?.done);
    })();
    expect(await causeOf(rest)).toBe('unreachable');
    await until(() => local.seen.some(({ ended }) => ended));
    expect(await causeOf(fetch(`${url}/hello`))).toBe('signed_out');
    // The one that did it goes on.
    const [still] = await device.hestia.services(['llm::ollama']);
    expect((await still?.fetch(`${still.url}/hello`))?.status).toBe(200);
    lost.hestia.vault.lock();
  });

  test('two requests at once share one', async () => {
    const { fetch, url } = await linked();
    device.hestia.vault.lock();
    await device.hestia.vault.unlock({ passphrase });
    const before = opened;
    await Promise.all([fetch(url), fetch(url), fetch(url)]);
    expect(opened).toBe(before + 1);
  });
});

describe('a relay that means no good', () => {
  test('sees nothing but lengths, and those say little', async () => {
    store.update({
      services: [
        {
          ...service,
          address: `${local.url}/marker-path`,
          header: { name: 'X-Key', value: 'marker-key' },
        },
      ],
    });
    const { fetch, url } = await linked();
    passed = [];
    const answer = await fetch(`${url}/marker-path`, {
      method: 'POST',
      headers: { 'X-Synthetic': 'marker-header' },
      body: 'marker-body marker-answer'.repeat(50),
    });
    expect(await answer.text()).toContain('marker-answer');
    expect(passed.length).toBeGreaterThan(4);
    for (const { message } of passed) {
      for (const marker of [...markers, service.name, link.key, passphrase]) {
        expect(message.includes(marker)).toBe(false);
      }
    }
    const lengths = new Set(
      passed.map(({ side, message }) => message.length - (side === 'home' ? 5 : 0) - 16),
    );
    for (const length of lengths) expect([512, 1024, 2048, 4096, 48 + 16 - 16]).toContain(length);
  });

  const change = (message: Buffer) => {
    const changed = Buffer.from(message);
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    return changed;
  };
  let held: Buffer | undefined;
  const wrongs: Record<string, (message: Buffer) => Buffer[]> = {
    changes: (message) => [change(message)],
    'cuts off': (message) => [message.subarray(0, -1)],
    repeats: (message) => [message, message],
    drops: () => [],
    swaps: (message) => {
      if (!held) {
        held = Buffer.from(message);
        return [];
      }
      return [message, held];
    },
    invents: (message) => [Buffer.concat([message.subarray(0, 5), randomBytes(528)]), message],
  };
  for (const [what, wrong] of Object.entries(wrongs)) {
    for (const from of ['app', 'home'] as const) {
      test(`${what} a message from the ${from}: the connection ends`, async () => {
        const { fetch, url } = await linked();
        const reader = (await fetch(`${url}/ticks`)).body?.getReader();
        await reader?.read();
        held = undefined;
        let done = what === 'swaps' ? 2 : 1;
        tamper = (side, message) => (side === from && done-- > 0 ? wrong(message) : [message]);
        // Something has to be sent by the app as well.
        const more = causeOf(fetch(`${url}/a`));
        const second = causeOf(fetch(`${url}/b`));
        const rest = (async () => {
          while (!(await reader?.read())?.done);
        })();
        expect(await causeOf(rest)).toBe('unreachable');
        await more;
        await second;
        tamper = (_, message) => [message];
        expect((await fetch(url)).status).toBe(200);
      });
    }
  }

  test('leads the app to another home: it gets no answer', async () => {
    const { fetch, url } = await linked();
    device.hestia.vault.lock();
    await device.hestia.vault.unlock({ passphrase });
    // A second home of the same person, whose program has another key for the very same link ID.
    store.update({ links: [{ ...link, key: newLink().key }] });
    expect(await causeOf(fetch(url))).toBe('not_linked');
    expect(local.seen).toEqual([]);
  });
});

// SPDX-License-Identifier: Apache-2.0

// Both ways of the proxy with the real programs: only the internet is played. The programs (AGPL) are for the tests
// only; this folder is never shipped.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { coreAt } from 'hestia-link/src/core.ts';
import { Relay } from 'hestia-link/src/relay.ts';
import { type Forward, NotAllowed, Unreachable } from 'hestia-net';
import { fromBase64Url, NewHomeResponse, writeLinkCode } from 'hestia-protocol';
import { coreAt as proxyCoreAt } from 'hestia-proxy/src/core.ts';
import { ProxyServer } from 'hestia-proxy/src/proxy.ts';
import { enrol, Line } from 'hestia-sidecar/src/line.ts';
import { approveTarget, endTarget } from 'hestia-sidecar/src/links.ts';
import { Store } from 'hestia-sidecar/src/store.ts';
import { noise } from 'hestia-sidecar/src/testing.ts';
import * as v from 'valibot';
import { HestiaError } from '../src/index.ts';
import { appOrigin, Device, passphrase } from './device.ts';

const api = 'https://api.example.com';
const other = 'https://other.example.com';
const domain = 'example.notes';

let core: TestServer;
let hestia: Bun.Server<unknown>;
let proxy: ProxyServer;
let folder: string;
let cookie: string;
let device: Device;
/** Each home with its program. */
let homes: { id: string; store: Store; line: Line; link: string }[];
/** What went out to the internet, and from where. */
let calls: (Forward & { from: string })[];
let internet: (call: Forward) => Response | Promise<Response>;

const address = () => `http://localhost:${hestia.port}`;
const outFrom = (from: string) => ({
  forward: async (call: Forward) => {
    calls.push({ ...call, from });
    return internet(call);
  },
});

beforeEach(async () => {
  homes = [];
  calls = [];
  internet = ({ url }) => new Response(`hello from ${url.pathname}`);
  const relay = new Relay({
    app: (token) => coreAt(address()).app(token),
    home: (token) => coreAt(address()).home(token),
  });
  hestia = Bun.serve({
    port: 0,
    fetch: (request, server) => {
      const { pathname } = new URL(request.url);
      return pathname.endsWith('/link/connect')
        ? relay.fetch(request, server as never)
        : core.request(pathname, request as RequestInit);
    },
    websocket: relay.websocket as never,
  });
  core = new TestServer({ HESTIA_PUBLIC_URL: address() });
  core.time = Date.now();
  proxy = new ProxyServer(proxyCoreAt(address()), outFrom('hestia'), () => core.time);
  folder = mkdtempSync(join(tmpdir(), 'homes-'));
  cookie = cookieFrom(await core.setUp());
  device = await connect();
  await device.hestia.vault.create(passphrase);
});
afterEach(async () => {
  device.hestia.vault.lock();
  for (const { line } of homes) line.stop();
  await hestia.stop(true);
  await Bun.sleep(20);
  core.stop();
  rmSync(folder, { recursive: true });
});

async function connect(scopes = 'records link proxy'): Promise<Device> {
  const device = await Device.connect(core, cookie, address(), scopes);
  device.intercept = ({ path, init }) => {
    if (path !== '/api/v1/proxy') return undefined;
    const headers = new Headers(init.headers);
    headers.set('Origin', appOrigin);
    // As a browser does it: whoever gives up hears nothing more.
    const gone = new Promise<never>((_, reject) =>
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
    );
    return Promise.race([
      gone,
      proxy.fetch(new Request(`${address()}${path}`, { ...init, headers })),
    ]);
  };
  return device;
}
async function second(): Promise<Device> {
  const another = await connect();
  const { code } = await device.hestia.vault.createDeviceCode({ passphrase });
  await another.hestia.vault.join(code, passphrase);
  return another;
}
/** A home with its program running, linked with the app. */
async function link(name = 'diimitra') {
  const added = await core.post('/auth/homes', { name }, { Cookie: cookie });
  const { id, code } = v.parse(NewHomeResponse, await added.json());
  const [linkId, key] = [randomBytes(16), randomBytes(32)];
  const entry = {
    id: linkId.toString('base64url'),
    name: 'Notes',
    key: key.toString('base64url'),
    services: [],
    targets: [],
  };
  const store = new Store(join(folder, name));
  store.update({ home: await enrol(code), links: [entry] });
  const line = new Line(store, noise, { firstPause: 20, longestPause: 50 }, outFrom(name));
  const home = { id, store, line, link: entry.id };
  homes.push(home);
  await until(() => line.state === 'online');
  const homeId = fromBase64Url(id) ?? new Uint8Array();
  await device.hestia.link.add(writeLinkCode({ homeId, linkId, key }));
  return home;
}
async function until(done: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (done()) return;
    await Bun.sleep(20);
  }
  throw new Error('It never happened');
}
const decide = (what: 'approve' | 'end', origin: string) =>
  core.post(`/auth/targets/${what}`, { domain, origin }, { Cookie: cookie });
const causeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'worked',
    (error) =>
      error instanceof TypeError && error.cause instanceof HestiaError
        ? error.cause.code
        : `other: ${error}`,
  );

describe('through Hestia', () => {
  test('an address has to be asked for and approved first', async () => {
    const { proxy } = device.hestia;
    expect(await causeOf(proxy.fetch(`${api}/v1/models`))).toBe('target_not_approved');
    expect(await proxy.ask(api)).toBe('waiting');
    expect(await causeOf(proxy.fetch(`${api}/v1/models`))).toBe('target_not_approved');
    await decide('approve', api);
    expect(await proxy.ask(api)).toBe('approved');
    const answer = await proxy.fetch(`${api}/v1/models?all=1`, {
      method: 'POST',
      headers: { Authorization: 'Bearer of-the-target', 'Content-Type': 'text/plain' },
      body: 'Grüße',
    });
    expect(answer.url).toBe(`${api}/v1/models?all=1`);
    expect(await answer.text()).toBe('hello from /v1/models');
    expect([...answer.headers.keys()].filter((name) => name.startsWith('x-hestia'))).toEqual([]);
    const [call] = calls;
    expect(call).toMatchObject({ from: 'hestia', method: 'POST' });
    expect(call?.headers.get('authorization')).toBe('Bearer of-the-target');
    expect(JSON.stringify([...(call?.headers ?? [])])).not.toContain('hestia');
    expect(proxy.ask(`${api}/path`)).rejects.toMatchObject({ code: 'refused' });
  });

  test('answers of every kind come as the target gave them', async () => {
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    const { fetch } = device.hestia.proxy;
    internet = () => Response.json({ error: 'its own' }, { status: 401 });
    const refused = await fetch(api);
    expect([refused.status, await refused.json()]).toEqual([401, { error: 'its own' }]);
    internet = () => new Response(null, { status: 204 });
    expect((await fetch(api, { method: 'DELETE' })).status).toBe(204);
    internet = () => new Response(null, { status: 304 });
    expect((await fetch(api)).status).toBe(304);
    internet = () => Promise.reject(new Unreachable('No answer'));
    expect(await causeOf(fetch(api))).toBe('unreachable');
    internet = () => Promise.reject(new NotAllowed('Not public'));
    expect(await causeOf(fetch(api))).toBe('refused');
    expect(await causeOf(fetch('http://api.example.com'))).toBe('refused');
    const body = new Uint8Array(64 * 1024 * 1024 + 1);
    expect(await causeOf(fetch(api, { method: 'POST', body }))).toBe('too_large');
  });

  test('a token that ended is renewed once', async () => {
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    // Only the server's clock moves: to the device its token still looks good.
    core.time += 11 * 60_000;
    expect((await device.hestia.proxy.fetch(api)).status).toBe(200);
  });

  test('is given up with the reason of the app, before the answer and during it', async () => {
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    let gone = false;
    internet = ({ signal }) => {
      signal.addEventListener('abort', () => {
        gone = true;
      });
      return new Promise(() => {});
    };
    const stop = new AbortController();
    const waiting = device.hestia.proxy.fetch(api, { signal: stop.signal });
    await until(() => calls.length === 1);
    stop.abort(new Error('enough'));
    expect(waiting).rejects.toThrow('enough');
    await until(() => gone);
  });

  test('is not there without the right, or on a server without it', async () => {
    const plain = await connect('records link');
    await plain.hestia.vault.join(
      (await device.hestia.vault.createDeviceCode({ passphrase })).code,
      passphrase,
    );
    expect(await plain.hestia.proxy.routes()).toEqual([]);
    expect(await causeOf(plain.hestia.proxy.fetch(api))).toBe('refused');
    expect(plain.hestia.proxy.use('hestia')).rejects.toMatchObject({ code: 'refused' });
    expect(plain.count('/api/v1/proxy')).toBe(0);
  });
});

// Both ways have the same promises here.
describe.each(['hestia', 'home'])('redirects, through %s', (way) => {
  let allow: (origin: string) => Promise<void>;
  beforeEach(async () => {
    const home = way === 'home' ? await link() : undefined;
    allow = async (origin) => {
      await device.hestia.proxy.ask(origin);
      if (home) approveTarget(home.store, home.link, origin);
      else await decide('approve', origin);
    };
    await allow(api);
  });
  const to = (place: string, status = 302) =>
    new Response(null, { status, headers: { Location: place } });

  test('are followed on the same address, as the standard has it', async () => {
    internet = ({ url }) => (url.pathname === '/there' ? new Response('there') : to('there', 303));
    const headers = { Authorization: 'Bearer a', 'Content-Type': 'text/plain' };
    const answer = await device.hestia.proxy.fetch(`${api}/a`, {
      method: 'POST',
      headers,
      body: 'x',
    });
    expect([answer.url, await answer.text()]).toEqual([`${api}/there`, 'there']);
    expect(calls[1]).toMatchObject({ method: 'GET', body: null });
    expect(calls[1]?.headers.get('authorization')).toBe('Bearer a');
    internet = () => to(api);
    expect(await causeOf(device.hestia.proxy.fetch(api))).toBe('refused');
  });

  test('to another address need its approval, and take no key along', async () => {
    internet = ({ url }) => (url.origin === api ? to(`${other}/x`, 307) : new Response('other'));
    const options = {
      method: 'POST',
      headers: { Authorization: 'Bearer a', 'X-Api-Key': 'b', 'Content-Type': 'text/plain' },
      body: 'x',
    };
    expect(await causeOf(device.hestia.proxy.fetch(api, options))).toBe('target_not_approved');
    expect(calls.map(({ url }) => url.origin)).toEqual([api]);
    await allow(other);
    expect(await (await device.hestia.proxy.fetch(api, options)).text()).toBe('other');
    const headers = calls.at(-1)?.headers;
    expect(headers?.get('content-type')).toBe('text/plain');
    expect([headers?.get('authorization'), headers?.get('x-api-key')]).toEqual([null, null]);
    expect(calls.at(-1)?.method).toBe('POST');
  });

  test('are given back or refused if the app says so', async () => {
    internet = () => to(other);
    const manual = await device.hestia.proxy.fetch(api, { redirect: 'manual' });
    expect([manual.status, manual.headers.get('Location')]).toEqual([302, other]);
    expect(await causeOf(device.hestia.proxy.fetch(api, { redirect: 'error' }))).toBe('refused');
  });
});

describe('at home', () => {
  test('is chosen by itself with the link, and Hestia hears nothing of the calls', async () => {
    const hestiaRoute = { id: 'hestia', name: 'Hestia', readsTraffic: true, online: true };
    expect(await device.hestia.proxy.routes()).toEqual([{ ...hestiaRoute, chosen: true }]);
    // What was approved for Hestia does not hold at home.
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    const home = await link();
    expect(await device.hestia.proxy.routes()).toEqual([
      { id: home.id, name: 'diimitra', readsTraffic: false, online: true, chosen: true },
      { ...hestiaRoute, chosen: false },
    ]);
    const { fetch, ask } = device.hestia.proxy;
    expect(await causeOf(fetch(api))).toBe('target_not_approved');
    expect(await ask(api)).toBe('waiting');
    expect(home.store.content.links[0]?.targets).toEqual([{ origin: api, approved: false }]);
    approveTarget(home.store, home.link, api);
    expect(await ask(api)).toBe('approved');
    expect(await (await fetch(`${api}/v1`)).text()).toBe('hello from /v1');
    expect(calls.map(({ from }) => from)).toEqual(['diimitra']);
    expect(device.count('/api/v1/proxy')).toBe(0);
    endTarget(home.store, home.link, api);
    // Until the app hears that the line was cut.
    await Bun.sleep(50);
    expect(await causeOf(fetch(api))).toBe('target_not_approved');
    internet = () => Promise.reject(new NotAllowed('192.168.1.1'));
    approveTarget(home.store, home.link, '*');
    expect(await causeOf(fetch('https://router.example'))).toBe('refused');
  });

  test('when the home is away, nothing goes through Hestia instead', async () => {
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    const home = await link();
    home.line.stop();
    await Bun.sleep(50);
    expect(await causeOf(device.hestia.proxy.fetch(api))).toBe('home_offline');
    expect(device.hestia.proxy.ask(api)).rejects.toMatchObject({ code: 'home_offline' });
    await device.hestia.link.remove(home.id);
    expect(await causeOf(device.hestia.proxy.fetch(api))).toBe('not_linked');
    expect([device.count('/api/v1/proxy'), calls]).toEqual([0, []]);

    // Only the person changes that.
    await device.hestia.proxy.use('hestia');
    expect((await device.hestia.proxy.fetch(api)).status).toBe(200);
    expect(calls.map(({ from }) => from)).toEqual(['hestia']);
  });

  test('the choice holds on all devices, and a new link does not change it', async () => {
    const [cellar, attic] = [await link('cellar'), await link('attic')];
    const another = await second();
    const chosen = async (at: Device) =>
      (await at.hestia.proxy.routes()).filter(({ chosen }) => chosen).map(({ name }) => name);
    expect(await chosen(another)).toEqual(['cellar']);
    await device.hestia.proxy.use(attic.id);
    expect(await chosen(another)).toEqual(['attic']);
    await another.hestia.proxy.use('hestia');
    expect(await chosen(device)).toEqual(['Hestia']);
    await link('garage');
    expect(await chosen(device)).toEqual(['Hestia']);
    expect(device.hestia.proxy.use('nobody')).rejects.toMatchObject({ code: 'not_linked' });
    await device.hestia.link.remove(cellar.id);
    expect(device.hestia.proxy.use(cellar.id)).rejects.toMatchObject({ code: 'not_linked' });
    another.hestia.vault.lock();
  });

  test('a server that holds the choice back, or an old one out, does not get the calls', async () => {
    await device.hestia.proxy.ask(api);
    await decide('approve', api);
    await device.hestia.proxy.use('hestia');
    const early = await device.raw.records.changes({ since: 0 });
    const home = await link();
    await device.hestia.proxy.use(home.id);
    const usual = device.intercept;
    const answer = (records: unknown[]) => {
      device.intercept = (call) =>
        call.path === '/api/v1/records/get'
          ? Response.json({ epoch: early.epoch, records })
          : usual(call);
    };
    for (const records of [[null], [early.records[0]], [{ ...early.records[0], rev: 999 }]]) {
      answer(records);
      expect(await causeOf(device.hestia.proxy.fetch(api))).not.toBe('worked');
      expect(device.count('/api/v1/proxy')).toBe(0);
    }
  });

  test('needs the vault open', async () => {
    await link();
    device.hestia.vault.lock();
    expect(await causeOf(device.hestia.proxy.fetch(api))).toBe('locked');
  });
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLinkCode, writeEnrolmentCode } from 'hestia-protocol';
import { askForTarget } from './links.ts';
import { Store } from './store.ts';
import { Pages } from './ui.ts';
import { type NewLinkCode, type Overview, passHeader, type SignedIn, type State } from './wire.ts';

const password = 'synthetic correct horse';
const secretValue = 'Bearer synthetic-service-key';
const homeId = Buffer.alloc(16, 7).toString('base64url');
const home = { server: 'https://h.example', id: homeId, name: 'diimitra', credential: 'synthetic' };
const models = { name: 'Models', address: 'http://127.0.0.1:1', classes: ['llm::ollama'] };

let folder: string;
let store: Store;
let pages: Pages;
let browser: Browser;

const make = (plainHttp = false) =>
  new Pages({
    store,
    line: { state: 'online', usageOf: () => ({ last: 1, bytes: 2, connections: 0 }) },
    fingerprint: () => 'AA:BB',
    setup: { plainHttp, inContainer: false },
    folder: join(folder, 'pages'),
  });

/** Keeps cookies and what the page keeps, and names the origin as browsers do. */
class Browser {
  cookie = '';
  pass = '';
  readonly #host: string;
  readonly #secure: boolean;
  readonly #address: string;
  constructor(host = 'cellar.local:7443', secure = true, address = '192.168.1.9') {
    this.#host = host;
    this.#secure = secure;
    this.#address = address;
  }

  async ask(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const origin = `${this.#secure ? 'https' : 'http'}://${this.#host}`;
    const response = await pages.fetch(
      new Request(origin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Host: this.#host,
          ...(this.cookie && { Cookie: this.cookie }),
          ...(this.pass && { [passHeader]: this.pass }),
          ...(body !== undefined && { Origin: origin, 'Content-Type': 'application/json' }),
          ...headers,
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
      { secure: this.#secure, address: this.#address },
    );
    const set = response.headers.get('Set-Cookie');
    if (set) this.cookie = /Max-Age=0/.test(set) ? '' : (set.split(';')[0] ?? '');
    if (response.ok && /sign-in|setup|password/.test(path)) {
      this.pass = ((await response.clone().json()) as SignedIn).pass;
    }
    return response;
  }

  async code(path: string, body?: unknown, headers?: Record<string, string>) {
    const response = await this.ask(path, body, headers);
    if (response.ok) return response.status;
    return ((await response.json()) as { error: { code: string } }).error.code;
  }

  async overview() {
    return (await (await this.ask('/api/overview')).json()) as Overview;
  }
  async state() {
    return (await (await this.ask('/api/state')).json()) as State;
  }
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
  store = new Store(folder);
  pages = make();
  browser = new Browser();
});
afterEach(() => {
  setSystemTime();
  rmSync(folder, { recursive: true });
});

const setUp = () => browser.ask('/api/setup', { code: pages.setupCode, password });

describe('the first start', () => {
  test('the code from the log is needed to choose the password', async () => {
    expect(await browser.state()).toEqual({ needsSetup: true, signedIn: false, locked: false });
    expect(await browser.code('/api/setup', { code: 'ABCD-ABCD-ABCD', password })).toBe(
      'setup_code_wrong',
    );
    expect(store.hasPassword).toBe(false);
    expect((await setUp()).status).toBe(200);
    expect(await browser.state()).toEqual({ needsSetup: false, signedIn: true, locked: false });
  });

  test('the code may be typed in small letters and without its dashes', async () => {
    const code = pages.setupCode?.toLowerCase().replaceAll('-', ' ');
    expect(await browser.code('/api/setup', { code, password })).toBe(200);
  });

  test('a short password is refused', async () => {
    const short = { code: pages.setupCode, password: 'elevenchars' };
    expect(await browser.code('/api/setup', short)).toBe('password_short');
  });

  test('it works once', async () => {
    const code = pages.setupCode;
    await setUp();
    expect(pages.setupCode).toBeNull();
    expect(await browser.code('/api/setup', { code, password: 'another synthetic one' })).toBe(
      'already_set_up',
    );
    expect(await store.isPassword(password)).toBe(true);
    expect(make().setupCode).toBeNull();
  });

  test('guessing the code slows down', async () => {
    for (let i = 0; i < 5; i++) await browser.code('/api/setup', { code: 'x', password });
    expect(await browser.code('/api/setup', { code: pages.setupCode, password })).toBe('too_many');
  });
});

describe('signing in', () => {
  beforeEach(setUp);

  test('the cookie stays with the browser and this site', async () => {
    const response = await new Browser().ask('/api/sign-in', { password });
    const cookie = response.headers.get('Set-Cookie');
    expect(cookie).toContain('__Host-');
    for (const part of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/']) {
      expect(cookie).toContain(part);
    }
  });

  // Browsers send a cookie to every port of a computer, so other programs there get to see it.
  test('the cookie alone opens nothing, nor does what the page keeps', async () => {
    const { cookie, pass } = browser;
    expect(pass.length).toBeGreaterThan(40);
    expect(cookie).not.toContain(pass);
    const other = new Browser();
    for (const [Cookie, itsPass] of [
      [cookie, ''],
      ['', pass],
      [cookie, 'x'.repeat(43)],
    ] as const) {
      other.cookie = Cookie;
      other.pass = itsPass;
      expect((await other.state()).signedIn).toBe(false);
      expect(await other.code('/api/services', models)).toBe('not_signed_in');
    }
    expect((await browser.state()).signedIn).toBe(true);
  });

  test('nothing but the state is told to strangers', async () => {
    const stranger = new Browser();
    expect(await stranger.code('/api/overview')).toBe('not_signed_in');
    for (const [path, body] of Object.entries({
      '/api/home': { code: 'x' },
      '/api/home/end': {},
      '/api/services': models,
      '/api/services/end': { id: 'x' },
      '/api/services/test': { id: 'x' },
      '/api/links': { name: 'x', services: [] },
      '/api/links/services': { id: 'x', services: [] },
      '/api/links/end': { id: 'x' },
      '/api/links/targets/approve': { id: 'x', origin: '*' },
      '/api/links/targets/end': { id: 'x', origin: '*' },
      '/api/restart': { password, on: true },
      '/api/password': { password, newPassword: 'another synthetic one' },
    })) {
      expect([path, await stranger.code(path, body)]).toEqual([path, 'not_signed_in']);
    }
  });

  test('five wrong passwords slow down, also when they come at once, and only that visitor', async () => {
    const stranger = new Browser();
    const codes = await Promise.all(
      Array.from({ length: 7 }, () => stranger.code('/api/sign-in', { password: 'wrong' })),
    );
    expect(codes.filter((code) => code === 'password_wrong')).toHaveLength(5);
    expect(codes.filter((code) => code === 'too_many')).toHaveLength(2);
    expect(await stranger.code('/api/sign-in', { password })).toBe('too_many');
    const other = new Browser(undefined, true, '192.168.1.10');
    expect(await other.code('/api/sign-in', { password })).toBe(200);
    setSystemTime(Date.now() + 61_000);
    expect(await stranger.code('/api/sign-in', { password })).toBe(200);
  });

  test('ends by signing out, and after twelve hours without a visit', async () => {
    const kept = browser.cookie;
    setSystemTime(Date.now() + 11 * 60 * 60_000);
    expect((await browser.state()).signedIn).toBe(true);
    setSystemTime(Date.now() + 11 * 60 * 60_000);
    expect((await browser.state()).signedIn).toBe(true);
    setSystemTime(Date.now() + 13 * 60 * 60_000);
    expect((await browser.state()).signedIn).toBe(false);
    setSystemTime();
    await browser.ask('/api/sign-in', { password });
    expect(browser.cookie).not.toBe(kept);
    const again = browser.cookie;
    await browser.ask('/api/sign-out', {});
    browser.cookie = again;
    expect((await browser.state()).signedIn).toBe(false);
  });

  test('a new password signs out everybody else', async () => {
    const other = new Browser(undefined, true, '192.168.1.10');
    await other.ask('/api/sign-in', { password });
    const change = { password: 'wrong', newPassword: 'another synthetic one' };
    expect(await browser.code('/api/password', change)).toBe('password_wrong');
    expect(await browser.code('/api/password', { ...change, password })).toBe(200);
    expect((await browser.state()).signedIn).toBe(true);
    expect((await other.state()).signedIn).toBe(false);
    expect(await store.isPassword('another synthetic one')).toBe(true);
  });
});

describe('who may ask', () => {
  beforeEach(setUp);

  test('a page of somebody else changes nothing', async () => {
    for (const Origin of ['https://evil.example', 'null', 'https://cellar.local:8443', '']) {
      expect(await browser.code('/api/services', models, { Origin })).toBe('wrong_origin');
    }
    expect(store.content.services).toEqual([]);
  });

  test.each([
    ['localhost:7480', true],
    ['127.0.0.1:7480', true],
    ['localhost:9999', true],
    ['localhost', true],
    ['cellar.local:7480', false],
    ['192.168.1.5:7480', false],
    ['localhost.evil.example:7480', false],
    ['127.0.0.1.evil.example', false],
  ])('without HTTPS %s is answered: %p', async (host, answered) => {
    const plain = new Browser(host, false);
    const expected = answered ? 200 : 'use_https';
    expect(await plain.code('/api/state')).toBe(expected);
    if (answered) {
      expect(await plain.code('/api/sign-in', { password })).toBe(200);
      expect(plain.cookie).not.toContain('__Host-');
      expect((await plain.state()).signedIn).toBe(true);
    }
    pages = make(true);
    expect(await plain.code('/api/state')).toBe(200);
  });

  test('a session without HTTPS does not open the pages with it', async () => {
    const plain = new Browser('localhost:7480', false);
    await plain.ask('/api/sign-in', { password });
    const secure = new Browser('localhost:7443');
    secure.cookie = plain.cookie;
    secure.pass = plain.pass;
    expect((await secure.state()).signedIn).toBe(false);
  });

  test('every answer carries the headers that keep others out', async () => {
    for (const path of ['/', '/api/state', '/nothing']) {
      const { headers } = await browser.ask(path);
      expect(headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(headers.get('Cache-Control')).toBe('no-store');
    }
  });
});

describe('services', () => {
  beforeEach(setUp);

  test('are added, changed and removed, and their keys never come back out', async () => {
    const header = { name: 'Authorization', value: secretValue };
    expect(await browser.code('/api/services', { ...models, header })).toBe(204);
    const [kept] = (await browser.overview()).services;
    expect(kept).toEqual({ id: kept?.id ?? '', ...models, header: 'Authorization' });

    // Changed without typing the key again.
    const changed = { ...kept, name: 'More models', header: { name: 'Authorization' } };
    expect(await browser.code('/api/services', changed)).toBe(204);
    expect(store.content.services[0]).toMatchObject({ name: 'More models', header });

    const { header: _, ...without } = changed;
    await browser.ask('/api/services', without);
    expect(store.content.services[0]?.header).toBeUndefined();

    store.update({ home });
    await browser.ask('/api/links', { name: 'Notes', services: [kept?.id] });
    expect(await browser.code('/api/services/end', { id: kept?.id })).toBe(204);
    expect(store.content.services).toEqual([]);
    expect(store.content.links[0]?.services).toEqual([]);
  });

  test.each([
    [{ ...models, name: ' ' }, 'bad_name'],
    [{ ...models, name: 'x'.repeat(61) }, 'bad_name'],
    [{ ...models, address: 'http://169.254.169.254' }, 'bad_address'],
    [{ ...models, address: 'nonsense' }, 'bad_address'],
    [{ ...models, classes: ['llm::unheard'] }, 'bad_class'],
    [{ ...models, header: { name: 'X Y', value: 'x' } }, 'bad_header'],
    [{ ...models, header: { name: 'X', value: 'a\r\nHost: b' } }, 'bad_header'],
    [{ ...models, header: { name: 'X' } }, 'bad_header'],
    [{ ...models, id: 'unknown' }, 'not_found'],
    [{ name: 'x' }, 'bad_request'],
  ])('%j is refused as %s', async (service, code) => {
    expect(await browser.code('/api/services', service)).toBe(code);
    expect(store.content.services).toEqual([]);
  });

  test('the kept key goes to no other place than it was entered for', async () => {
    const header = { name: 'Authorization', value: secretValue };
    await browser.ask('/api/services', { ...models, header });
    const [kept] = (await browser.overview()).services;
    const moved = { ...kept, address: 'http://127.0.0.1:2', header: { name: 'Authorization' } };
    expect(await browser.code('/api/services', moved)).toBe('bad_header');
  });

  test('two cannot have the same name', async () => {
    await browser.ask('/api/services', models);
    expect(await browser.code('/api/services', models)).toBe('name_taken');
  });

  test('are tried', async () => {
    await browser.ask('/api/services', models);
    const [kept] = (await browser.overview()).services;
    const answer = await browser.ask('/api/services/test', { id: kept?.id });
    expect(await answer.json()).toMatchObject({ works: false });
  });

  test('from a configuration file they can only be looked at', async () => {
    store = new Store(folder, [{ id: 'f', ...models }]);
    pages = make();
    browser = new Browser();
    await browser.ask('/api/sign-in', { password });
    expect((await browser.overview()).servicesAreFixed).toBe(true);
    expect(await browser.code('/api/services', { ...models, name: 'x' })).toBe('fixed');
    expect(await browser.code('/api/services/end', { id: 'f' })).toBe('fixed');
  });
});

describe('apps', () => {
  let id: string;
  beforeEach(async () => {
    await setUp();
    store.update({ home });
    await browser.ask('/api/services', models);
    id = store.content.services[0]?.id ?? '';
  });

  test('are linked with a code that is told once', async () => {
    const answer = await browser.ask('/api/links', { name: 'Notes', services: [id, 'unknown'] });
    const { code } = (await answer.json()) as NewLinkCode;
    const [link] = store.content.links;
    const read = readLinkCode(code);
    if (!read || read === 'enrolment_code') throw new Error('not a code');
    const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
    expect(text(read.homeId)).toBe(homeId);
    expect(text(read.linkId)).toBe(link?.id ?? '');
    expect(text(read.key)).toBe(link?.key ?? '');
    expect(link?.services).toEqual([id]);

    const told = await (await browser.ask('/api/overview')).text();
    expect(told).toContain('Notes');
    expect(told).not.toContain(link?.key ?? '');
    expect(told).not.toContain(home.credential);
  });

  test('what they may use can change, and may be nothing', async () => {
    expect(await browser.code('/api/links', { name: 'Proxy only', services: [] })).toBe(200);
    expect(store.content.links[0]?.services).toEqual([]);
    store.update({ links: [] });
    await browser.ask('/api/links', { name: 'Notes', services: [id] });
    expect(await browser.code('/api/links', { name: 'Notes', services: [id] })).toBe('name_taken');
    const [link] = store.content.links;
    expect(await browser.code('/api/links/services', { id: link?.id, services: [] })).toBe(204);
    expect(store.content.links[0]?.services).toEqual([]);
    expect(await browser.code('/api/links/end', { id: link?.id })).toBe(204);
    expect(await browser.code('/api/links/end', { id: link?.id })).toBe('not_found');
    expect(store.content.links).toEqual([]);
  });

  test('call the addresses they have asked for and that were allowed', async () => {
    await browser.ask('/api/links', { name: 'Notes', services: [id] });
    const link = store.content.links[0]?.id ?? '';
    const [api, mcp] = ['https://api.example.com', 'https://mcp.example.com'];
    const answer = (what: 'approve' | 'end', origin: string, app = link) =>
      browser.code(`/api/links/targets/${what}`, { id: app, origin });
    const shown = async () => {
      const [{ any, targets } = {}] = (await browser.overview()).links;
      return { any, targets };
    };
    expect(await answer('approve', api)).toBe('not_found');
    askForTarget(store, link, api);
    askForTarget(store, link, mcp);
    expect(await answer('approve', api)).toBe(204);
    expect(await shown()).toEqual({
      any: false,
      targets: [
        { origin: mcp, approved: false },
        { origin: api, approved: true },
      ],
    });
    expect(await answer('end', mcp)).toBe(204);
    expect(await answer('approve', '*', 'nobody')).toBe('not_found');
    expect(await answer('approve', '*')).toBe(204);
    expect(await shown()).toEqual({ any: true, targets: [{ origin: api, approved: true }] });
    expect((await browser.overview()).notes.map(({ id }) => id)).toContain('proxy_any');
    await answer('end', '*');
    await answer('end', api);
    expect(await shown()).toEqual({ any: false, targets: [] });
  });

  test('need a connection with Hestia', async () => {
    expect(await browser.code('/api/home/end', {})).toBe(204);
    expect(await browser.code('/api/links', { name: 'Notes', services: [id] })).toBe('no_home');
  });
});

describe('Hestia', () => {
  beforeEach(setUp);

  test('is connected by its code', async () => {
    const enrolled = { id: homeId, name: 'diimitra', credential: 'synthetic' };
    const hestia = Bun.serve({ port: 0, fetch: () => Response.json(enrolled) });
    const server = `http://127.0.0.1:${hestia.port}`;
    const code = writeEnrolmentCode({ server, secret: 'synthetic' });
    expect(await browser.code('/api/home', { code })).toBe(204);
    expect((await browser.overview()).home).toEqual({ name: 'diimitra', server });
    expect(await browser.code('/api/home', { code })).toBe('has_home');
    await hestia.stop(true);
  });

  test('a wrong code is explained', async () => {
    const answer = await browser.ask('/api/home', { code: 'nonsense' });
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain('not a code for a home link');
  });
});

test('the built pages, and nothing beside them', async () => {
  expect((await browser.ask('/')).status).toBe(503);
  mkdirSync(join(folder, 'pages/assets'), { recursive: true });
  writeFileSync(join(folder, 'pages/index.html'), '<p>here</p>');
  writeFileSync(join(folder, 'pages/assets/a-1.js'), 'here()');
  writeFileSync(join(folder, 'pages/secret'), 'not here');
  for (const path of ['/', '/security']) {
    expect(await (await browser.ask(path)).text()).toBe('<p>here</p>');
  }
  const script = await browser.ask('/assets/a-1.js');
  expect(await script.text()).toBe('here()');
  expect(script.headers.get('Content-Type')).toContain('javascript');
  expect(script.headers.get('Cache-Control')).toContain('immutable');
  for (const name of ['..%2fsecret', '%2e%2e%2fsecret', '.hidden', 'none.js']) {
    expect((await browser.ask(`/assets/${name}`)).status).toBe(404);
  }
});

test('after a restart with the password asked for, signing in opens everything', async () => {
  await setUp();
  store.update({ home });
  expect(await browser.code('/api/restart', { password: 'wrong', on: true })).toBe(
    'password_wrong',
  );
  expect(await browser.code('/api/restart', { password, on: true })).toBe(204);
  expect(readFileSync(join(folder, 'sidecar.json'), 'utf8')).not.toContain(homeId);
  store = new Store(folder);
  pages = make();
  browser = new Browser();
  expect(await browser.state()).toEqual({ needsSetup: false, signedIn: false, locked: true });
  await browser.ask('/api/sign-in', { password });
  expect((await browser.overview()).home?.name).toBe('diimitra');
  expect((await browser.overview()).notes).toEqual([]);
});

// SPDX-License-Identifier: AGPL-3.0-only

// Against a server here with a certificate of its own authority, so nothing leaves this computer.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Forward, Forwarder, NotAllowed, Unreachable } from './forward.ts';

const folder = mkdtempSync(join(tmpdir(), 'hestia-net-'));
const openssl = (...args: string[]) => {
  const { exitCode, stderr } = Bun.spawnSync(['openssl', ...args], { cwd: folder, stderr: 'pipe' });
  if (exitCode !== 0) throw new Error(stderr.toString());
};
let server: Bun.Server<undefined>;
let seen: { url: string; headers: Headers; body: string }[];
let asked: string[];
let gone: Promise<void>;
/** What each name leads to. */
let names: Record<string, string[]>;
let forwarder: Forwarder;

beforeAll(() => {
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'];
  openssl('req', '-x509', ...key, '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=test');
  openssl(
    ...['req', '-x509', ...key, '-keyout', 'key.pem', '-out', 'cert.pem', '-subj', '/CN=good'],
    ...['-CA', 'ca.pem', '-CAkey', 'ca.key', '-addext', 'subjectAltName=DNS:good.test'],
    ...['-addext', 'basicConstraints=critical,CA:FALSE'],
  );
  server = Bun.serve({
    port: 0,
    tls: { cert: Bun.file(join(folder, 'cert.pem')), key: Bun.file(join(folder, 'key.pem')) },
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      if (pathname === '/redirect') {
        return new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/' } });
      }
      if (pathname === '/endless') {
        let left = () => {};
        gone = new Promise((resolve) => {
          left = resolve;
        });
        request.signal.addEventListener('abort', () => left());
        return new Response(
          new ReadableStream({ start: (controller) => controller.enqueue(Buffer.from('first')) }),
        );
      }
      seen.push({ url: pathname + search, headers: request.headers, body: await request.text() });
      return new Response('hello', { headers: { 'X-Answer': 'yes' } });
    },
  });
});
afterAll(() => {
  server.stop(true);
  rmSync(folder, { recursive: true });
});
beforeEach(() => {
  seen = [];
  asked = [];
  names = { 'good.test': ['127.0.0.1'], 'other.test': ['127.0.0.1'] };
  forwarder = new Forwarder({
    lookup: async (name) => {
      asked.push(name);
      return names[name] ?? [];
    },
    // Here, "public" is this computer.
    isBlocked: (ip) => ip !== '127.0.0.1',
    ca: readFileSync(join(folder, 'ca.pem'), 'utf8'),
  });
});

const call = (address: string, more: Partial<Forward> = {}) =>
  forwarder.forward({
    url: new URL(address.replace('.test', `.test:${server.port}`)),
    method: 'GET',
    headers: new Headers(),
    body: null,
    signal: new AbortController().signal,
    ...more,
  });

test('goes to the address that was checked, under the name that was asked for', async () => {
  const answer = await call('https://good.test/v1/chat?x=1', {
    method: 'POST',
    headers: new Headers({ Authorization: 'Bearer KEY' }),
    body: new TextEncoder().encode('ask'),
  });
  expect(await answer.text()).toBe('hello');
  expect(answer.headers.get('X-Answer')).toBe('yes');
  expect(seen).toEqual([{ url: '/v1/chat?x=1', headers: expect.anything(), body: 'ask' }]);
  expect(seen[0]?.headers.get('Host')).toBe(`good.test:${server.port}`);
  expect(seen[0]?.headers.get('Authorization')).toBe('Bearer KEY');
});

test('a body that comes in pieces keeps the length it has', async () => {
  const body = new ReadableStream({
    async start(controller) {
      for (const piece of ['one', 'two']) {
        controller.enqueue(new TextEncoder().encode(piece));
        await Bun.sleep(5);
      }
      controller.close();
    },
  });
  const headers = new Headers({ 'Content-Length': '6' });
  await call('https://good.test/', { method: 'PUT', headers, body });
  expect(seen[0]?.body).toBe('onetwo');
  expect(seen[0]?.headers.get('Content-Length')).toBe('6');
  expect(seen[0]?.headers.get('Transfer-Encoding')).toBeNull();
});

test('a certificate for another name is refused, on a fresh line and on one that is open already', async () => {
  await expect(call('https://other.test/')).rejects.toBeInstanceOf(Unreachable);
  await (await call('https://good.test/')).text();
  await expect(call('https://other.test/')).rejects.toBeInstanceOf(Unreachable);
  expect(seen).toHaveLength(1);
});

test('a certificate of an unknown authority is refused', async () => {
  const strict = new Forwarder({ lookup: async () => ['127.0.0.1'], isBlocked: () => false });
  const url = new URL(`https://good.test:${server.port}/`);
  const { signal } = new AbortController();
  await expect(
    strict.forward({ url, method: 'GET', headers: new Headers(), body: null, signal }),
  ).rejects.toBeInstanceOf(Unreachable);
});

test('one bad address among good ones is enough to refuse', async () => {
  names['good.test'] = ['127.0.0.1', '10.0.0.1'];
  await expect(call('https://good.test/')).rejects.toBeInstanceOf(NotAllowed);
  names['good.test'] = ['10.0.0.1', '127.0.0.1'];
  await expect(call('https://good.test/')).rejects.toBeInstanceOf(NotAllowed);
  expect(seen).toEqual([]);
});

test('the name is looked up once, so what it leads to cannot change after the check', async () => {
  await call('https://good.test/');
  expect(asked).toEqual(['good.test']);
  names['good.test'] = ['10.0.0.1'];
  await expect(call('https://good.test/')).rejects.toBeInstanceOf(NotAllowed);
});

test('an address instead of a name is checked just the same', async () => {
  const real = new Forwarder();
  for (const host of ['127.0.0.1', '[::1]', '[::ffff:7f00:1]', '2130706433', '169.254.169.254']) {
    const url = new URL(`https://${host}/`);
    const { signal } = new AbortController();
    await expect(
      real.forward({ url, method: 'GET', headers: new Headers(), body: null, signal }),
    ).rejects.toBeInstanceOf(NotAllowed);
  }
});

test('this computer has a name as well', async () => {
  const { signal } = new AbortController();
  const url = new URL('https://localhost/');
  await expect(
    new Forwarder().forward({ url, method: 'GET', headers: new Headers(), body: null, signal }),
  ).rejects.toBeInstanceOf(NotAllowed);
});

test('a name that leads nowhere', () =>
  expect(call('https://nowhere.test/')).rejects.toBeInstanceOf(Unreachable));

test('the next of several addresses, if the first does not answer', async () => {
  // Nobody listens there, and it is this computer all the same.
  names['good.test'] = ['127.0.0.9', '127.0.0.1'];
  const both = new Forwarder({
    lookup: async () => names['good.test'] ?? [],
    isBlocked: () => false,
    ca: readFileSync(join(folder, 'ca.pem'), 'utf8'),
  });
  const url = new URL(`https://good.test:${server.port}/`);
  const { signal } = new AbortController();
  const answer = await both.forward({
    url,
    method: 'GET',
    headers: new Headers(),
    body: null,
    signal,
  });
  expect(answer.status).toBe(200);
});

test('a redirect comes back instead of being followed', async () => {
  const answer = await call('https://good.test/redirect');
  expect(answer.status).toBe(302);
  expect(answer.headers.get('Location')).toBe('https://127.0.0.1/');
});

test('who leaves ends the call', async () => {
  const leaving = new AbortController();
  const answer = await call('https://good.test/endless', { signal: leaving.signal });
  const reader = answer.body?.getReader();
  await reader?.read();
  leaving.abort();
  await gone;
});

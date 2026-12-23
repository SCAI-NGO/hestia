// SPDX-License-Identifier: AGPL-3.0-only

// Begun as Chatsundere's tests (apps/proxy-service/tests/{proxy,cors}.test.ts at 3c9a55b). The requests go over real
// sockets, for what happens when somebody leaves. The target is played here; how it is reached, hestia-net tests.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { type Forward, NotAllowed, Unreachable } from 'hestia-net';
import type { ProxyAccess } from 'hestia-protocol';
import { coreAt } from './core.ts';
import { ProxyServer } from './proxy.ts';

const page = 'https://app.example.com';
const api = 'https://api.example.com';
const evil = 'https://evil.example';
let now: number;
let accounts: Record<string, ProxyAccess>;
/** Like core: CORS headers for origins somebody has approved once, whatever the token. */
let core: Bun.Server<undefined>;
let coreAnswers: boolean;
let proxy: ProxyServer;
let server: Bun.Server<undefined>;
let calls: Forward[];
let target: (call: Forward) => Response | Promise<Response>;
/** What anybody has written to the log. */
let log: string[];

beforeEach(() => {
  now = Date.parse('2037-03-02T12:00:00Z');
  coreAnswers = true;
  accounts = {
    token: {
      grant: 'grant',
      origin: page,
      expiresAt: now / 1000 + 600,
      any: false,
      targets: [
        { origin: api, approved: true },
        { origin: 'https://waiting.example.com', approved: false },
      ],
    },
  };
  core = Bun.serve({
    port: 0,
    fetch(request) {
      const origin = request.headers.get('Origin');
      const headers: Record<string, string> =
        origin === page ? { 'Access-Control-Allow-Origin': page, Vary: 'Origin' } : {};
      if (!coreAnswers) return new Response('down', { status: 500 });
      if (new URL(request.url).pathname !== '/api/v1/proxy/targets') throw new Error('Not this');
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
      const access = accounts[token];
      if (access) return Response.json(access, { headers });
      headers['WWW-Authenticate'] = 'Bearer scope="proxy"';
      const error = { code: 'invalid_token', message: 'The access token is not valid.' };
      return Response.json({ error }, { status: 401, headers });
    },
  });
  calls = [];
  target = () => new Response('hello', { headers: { 'Content-Type': 'text/plain' } });
  proxy = new ProxyServer(
    coreAt(`http://127.0.0.1:${core.port}`),
    {
      forward: async (call: Forward) => {
        calls.push(call);
        return target(call);
      },
    },
    () => now,
  );
  server = Bun.serve({ port: 0, fetch: proxy.fetch });
  log = [];
  for (const method of ['log', 'error', 'warn', 'info'] as const) {
    spyOn(console, method).mockImplementation((...said) => void log.push(String(said)));
  }
});
afterEach(() => {
  server.stop(true);
  core.stop(true);
  expect(log).toEqual([]);
});

interface Asked extends RequestInit {
  token?: string | null;
  to?: string | null;
}
function ask({ token = 'token', to = `${api}/v1/chat?key=1`, ...init }: Asked = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('X-Hestia-Authorization', `Bearer ${token}`);
  if (to) headers.set('X-Hestia-Target', to);
  if (!headers.has('Origin')) headers.set('Origin', page);
  return fetch(`http://127.0.0.1:${server.port}/api/v1/proxy`, {
    redirect: 'manual',
    ...init,
    headers,
  });
}
const code = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe('a call', () => {
  test('reaches the target as the app has made it', async () => {
    const response = await ask({
      method: 'PATCH',
      body: 'the question',
      headers: { Authorization: 'Bearer TARGET', 'Mcp-Session-Id': 'S', 'Content-Type': 'a/b' },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('hello');
    expect(response.headers.get('Content-Type')).toBe('text/plain');
    const [call] = calls;
    expect(call?.url.href).toBe(`${api}/v1/chat?key=1`);
    expect(call?.method).toBe('PATCH');
    expect(call?.headers.get('Authorization')).toBe('Bearer TARGET');
    expect(call?.headers.get('Mcp-Session-Id')).toBe('S');
    expect(call?.headers.get('Content-Type')).toBe('a/b');
    expect(call?.headers.get('Content-Length')).toBe('12');
    expect(await new Response(call?.body).text()).toBe('the question');
  });

  test("never takes the app's token along, nor where it comes from", async () => {
    await ask({ headers: { Cookie: 'hestia_session=1', 'X-Forwarded-For': '203.0.113.7' } });
    const sent = [...(calls[0]?.headers ?? [])].flat().join('\n');
    expect(sent).not.toMatch(/token|hestia|app\.example|203\.0\.113/i);
  });

  test('gets the status of the target, and says whose it is', async () => {
    target = () => new Response('no', { status: 401, headers: { 'WWW-Authenticate': 'Bearer x' } });
    const response = await ask();
    expect(response.status).toBe(401);
    expect(response.headers.get('X-Hestia-Status')).toBe('401');
    expect(response.headers.get('WWW-Authenticate')).toBe('Bearer x');
    expect((await ask({ token: 'other' })).headers.get('X-Hestia-Status')).toBeNull();
  });

  test('gets a redirect as 300, or the browser would take the token there', async () => {
    target = () => new Response(null, { status: 307, headers: { Location: `${evil}/` } });
    const response = await ask();
    expect(response.status).toBe(300);
    expect(response.headers.get('X-Hestia-Status')).toBe('307');
    expect(response.headers.get('Location')).toBe(`${evil}/`);
    expect(calls).toHaveLength(1);
  });

  test('is never kept by the browser, for which all targets are one address', async () => {
    target = () =>
      new Response('x', { headers: { 'Cache-Control': 'max-age=9999', 'Set-Cookie': 'a=b' } });
    const { headers } = await ask();
    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(headers.get('Set-Cookie')).toBeNull();
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
  });

  test('comes back piece by piece', async () => {
    let more = (_: string) => {};
    target = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            more = (text) => controller.enqueue(new TextEncoder().encode(text));
            more('one');
          },
        }),
      );
    const reader = (await ask()).body?.getReader();
    const read = async () => new TextDecoder().decode((await reader?.read())?.value);
    expect(await read()).toBe('one');
    more('two');
    expect(await read()).toBe('two');
    await reader?.cancel();
  });
});

describe('ends', () => {
  const endless = () =>
    new Response(new ReadableStream({ start: (c) => c.enqueue(Buffer.from('.')) }));
  const ended = async () => {
    const { signal } = calls[0] ?? {};
    if (!signal?.aborted)
      await new Promise((resolve) => signal?.addEventListener('abort', resolve));
  };

  test('when the app leaves', async () => {
    target = endless;
    const leaving = new AbortController();
    const response = await ask({ signal: leaving.signal });
    await response.body?.getReader().read();
    leaving.abort();
    await ended();
  });

  test('when the app leaves before there is an answer', async () => {
    let called = () => {};
    const waiting = new Promise<void>((resolve) => {
      called = resolve;
    });
    target = () => {
      called();
      return new Promise(() => {});
    };
    const leaving = new AbortController();
    const response = ask({ signal: leaving.signal });
    await waiting;
    leaving.abort();
    await expect(response).rejects.toThrow();
    await ended();
  });

  test('within half a minute, once the person has taken the approval back', async () => {
    target = endless;
    await ask();
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(false);
    if (accounts.token) accounts.token.targets = [];
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  test('likewise once the app was removed, but not because its token has run out', async () => {
    target = endless;
    await ask();
    delete accounts.token;
    now += 600_000;
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(false);
    now -= 1000;
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  test('after an hour, when nobody can say any more whether it is still wanted', async () => {
    target = endless;
    await ask();
    now += 3_600_000;
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  test('not because core is away for a moment', async () => {
    target = endless;
    await ask();
    coreAnswers = false;
    await proxy.check();
    expect(calls[0]?.signal.aborted).toBe(false);
  });
});

describe('refuses', () => {
  const refused = async (response: Response, status: number, expected: string) => {
    expect(response.status).toBe(status);
    expect(await code(response)).toBe(expected);
    // Or the app could not read why.
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(page);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(calls).toEqual([]);
  };

  test('without a token, and with one core does not know', async () => {
    await refused(await ask({ token: null }), 401, 'invalid_token');
    const unknown = await ask({ token: 'unknown' });
    expect(unknown.headers.get('WWW-Authenticate')).toBe('Bearer scope="proxy"');
    await refused(unknown, 401, 'invalid_token');
  });

  test("the target's own credential does not count as one", async () =>
    refused(
      await ask({ token: null, headers: { Authorization: 'Bearer token' } }),
      401,
      'invalid_token',
    ));

  test('what is no address', async () => {
    await refused(await ask({ to: null }), 400, 'bad_target');
    await refused(await ask({ to: 'http://api.example.com' }), 400, 'bad_target');
  });

  test('what nobody has approved, and what still waits', async () => {
    await refused(await ask({ to: `${evil}/` }), 403, 'target_not_approved');
    await refused(await ask({ to: `${api}:8443/` }), 403, 'target_not_approved');
    await refused(await ask({ to: `${api}.evil.example/` }), 403, 'target_not_approved');
    await refused(await ask({ to: 'https://waiting.example.com/' }), 403, 'target_not_approved');
  });

  test('a page with the token of another app', async () => {
    const response = await ask({ headers: { Origin: evil } });
    expect(response.status).toBe(403);
    expect(await code(response)).toBe('wrong_origin');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(calls).toEqual([]);
  });

  test('a method that is not about a resource', async () => {
    // fetch would not send CONNECT and TRACE at all.
    const answer = await proxy.fetch(
      Object.defineProperty(
        new Request('http://x/api/v1/proxy', {
          headers: { 'X-Hestia-Authorization': 'Bearer token', 'X-Hestia-Target': api },
        }),
        'method',
        { value: 'CONNECT' },
      ),
    );
    expect(answer.status).toBe(400);
  });

  test('too much at once', async () => {
    target = () => new Promise(() => {});
    const leaving = new AbortController();
    const many = Array.from({ length: 64 }, () => ask({ signal: leaving.signal }));
    while (calls.length < 64) await Bun.sleep(1);
    const response = await ask();
    expect(response.status).toBe(429);
    expect(await code(response)).toBe('too_many_requests');
    // A fresh token is the same app, and another app has its own.
    const { token } = accounts;
    if (!token) throw new Error();
    accounts = { ...accounts, fresh: { ...token }, other: { ...token, grant: 'other' } };
    expect((await ask({ token: 'fresh' })).status).toBe(429);
    const others = ask({ token: 'other', signal: leaving.signal });
    while (calls.length < 65) await Bun.sleep(1);
    many.push(others);
    leaving.abort();
    await Promise.allSettled(many);
    while (proxy.size > 0) await Bun.sleep(1);
    target = () => new Response('free again');
    expect((await ask()).status).toBe(200);
  });
});

test('with any public address approved, everything public goes', async () => {
  if (accounts.token) accounts.token.any = true;
  expect((await ask({ to: 'https://anywhere.example.com/' })).status).toBe(200);
});

test('a body that is too large is refused, also if it does not say so', async () => {
  const large = await ask({ method: 'POST', body: new Uint8Array(64 * 1024 * 1024 + 1) });
  expect(large.status).toBe(413);
  expect(calls).toEqual([]);

  target = async ({ body }) => {
    for await (const _ of body as ReadableStream) {
    }
    return new Response('taken');
  };
  const piece = new Uint8Array(1024 * 1024);
  let left = 65;
  const body = new ReadableStream({
    pull: (controller) => (left-- > 0 ? controller.enqueue(piece) : controller.close()),
  });
  const streamed = await ask({ method: 'POST', body, ...{ duplex: 'half' } });
  expect(streamed.status).toBe(413);
  expect(await code(streamed)).toBe('too_large');
});

test.each([
  [new NotAllowed('https://secret'), 403, 'target_blocked'],
  [new Unreachable('https://secret'), 502, 'target_unreachable'],
  [new Error('https://secret'), 502, 'target_unreachable'],
])('says what went wrong without repeating anything: %p', async (error, status, expected) => {
  target = () => Promise.reject(error);
  const response = await ask();
  expect(response.status).toBe(status);
  const text = await response.text();
  expect(text).toContain(expected);
  expect(text).not.toMatch(/secret|api\.example/);
});

test('core being away is no refusal', async () => {
  coreAnswers = false;
  const response = await ask();
  expect(response.status).toBe(503);
  expect(calls).toEqual([]);
});

describe('to browsers', () => {
  const preflight = (Origin: string, wanted = 'authorization,x-hestia-target,x-made-up') =>
    fetch(`http://127.0.0.1:${server.port}/api/v1/proxy`, {
      method: 'OPTIONS',
      headers: {
        Origin,
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': wanted,
      },
    });

  test('it allows an approved app every method and header', async () => {
    const response = await preflight(page);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(page);
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('PATCH');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('x-made-up');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });

  test('and nothing to any other page', async () => {
    for (const origin of [evil, `${page}.evil.example`, 'null']) {
      const { headers } = await preflight(origin);
      expect(headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(headers.get('Access-Control-Allow-Headers')).toBeNull();
    }
  });

  test('it shows the app all headers of the answer', async () => {
    const { headers } = await ask();
    expect(headers.get('Access-Control-Allow-Origin')).toBe(page);
    expect(headers.get('Access-Control-Expose-Headers')).toBe('*');
    expect(headers.get('Vary')).toBe('Origin');
  });
});

test('is alive, and is nothing else', async () => {
  const at = (path: string) => fetch(`http://127.0.0.1:${server.port}${path}`);
  expect(await (await at('/healthz')).json()).toEqual({ status: 'ok' });
  expect((await at('/api/v1/proxy/targets')).status).toBe(404);
  expect((await at('/')).status).toBe(404);
});

test('a status that is none counts as no answer, and the call is over', async () => {
  for (const status of [101, 999]) {
    target = () => Object.defineProperty(new Response('x'), 'status', { value: status });
    const response = await ask();
    expect(response.status).toBe(502);
    expect(await code(response)).toBe('target_unreachable');
    expect(calls.at(-1)?.signal.aborted).toBe(true);
    expect(proxy.size).toBe(0);
  }
});

// As a program of its own, since what Bun itself writes to the log goes past `console`.
test('an answer that breaks in the middle leaves no address in the log', async () => {
  const program = `
    import { ProxyServer } from ${JSON.stringify(`${import.meta.dir}/proxy.ts`)};
    const target = Bun.serve({ port: 0, fetch: () => new Response('no gzip at all', { headers: { 'Content-Encoding': 'gzip' } }) });
    const access = { grant: 'g', origin: 'https://a.example', expiresAt: 2 ** 40, any: true, targets: [] };
    const proxy = new ProxyServer(
      { ask: async () => ({ access, allowedOrigin: null }), allows: async () => null },
      { forward: ({ url }) => fetch(\`http://127.0.0.1:\${target.port}\${url.pathname}\${url.search}\`) },
    );
    const server = Bun.serve({ port: 0, development: false, fetch: proxy.fetch });
    await fetch(\`http://127.0.0.1:\${server.port}/api/v1/proxy\`, {
      headers: { 'X-Hestia-Authorization': 'Bearer t', 'X-Hestia-Target': 'https://b.example/marker-path?key=marker-key' },
    }).then((answer) => answer.text()).then(() => console.log('whole'), () => console.log('broken'));
    await Bun.sleep(50);
    console.log('size', proxy.size);
    process.exit(0);`;
  const child = Bun.spawn(['bun', '-e', program], {
    cwd: import.meta.dir,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const said = (
    await Promise.all([child.stdout, child.stderr].map((s) => new Response(s).text()))
  ).join('');
  expect(said).toContain('broken\nsize 0');
  expect(said).not.toMatch(/marker|127\.0\.0\.1/);
});

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { type Forward, NotAllowed, Unreachable } from 'hestia-net';
import { Frame, writeJson } from 'hestia-protocol';
import { Connection } from './connection.ts';
import { Budget } from './http.ts';
import type { Content, LinkEntry } from './store.ts';
import { App, noise, service } from './testing.ts';

const id = () => randomBytes(16).toString('base64url');
const homeId = new Uint8Array(randomBytes(16));

let local: ReturnType<typeof service>;
let other: ReturnType<typeof service>;
let content: Content;
let link: LinkEntry;
let budget: Budget;
let connections: Connection[];
/** What went to the internet, and how that answers. */
let calls: Forward[];
let internet: (call: Forward) => Response | Promise<Response>;
beforeEach(() => {
  local = service();
  other = service();
  link = {
    id: id(),
    name: 'Notes',
    key: randomBytes(32).toString('base64url'),
    services: ['s'],
    targets: [],
  };
  content = {
    home: null,
    services: [
      { id: 's', name: 'Ollama', address: local.url, classes: ['llm::ollama'] },
      { id: 'o', name: 'Other', address: other.url, classes: [] },
    ],
    links: [link],
  };
  budget = new Budget();
  connections = [];
  calls = [];
  internet = () => new Response('hello');
});
afterEach(() => {
  for (const connection of connections) connection.end();
  local.stop();
  other.stop();
});

const forwarder = {
  forward: async (call: Forward) => {
    calls.push(call);
    return internet(call);
  },
};

/** Each message in a turn of its own, as over a network. */
function connect(as: LinkEntry = link, home = homeId): App {
  let app: App | undefined;
  const connection: Connection = new Connection({
    noise,
    homeId,
    content: () => content,
    budget,
    forwarder,
    onAsk: (id, origin) => {
      content.links = content.links.map((one) =>
        one.id === id ? { ...one, targets: [...one.targets, { origin, approved: false }] } : one,
      );
      for (const connection of connections) connection.review();
    },
    send: (message) => queueMicrotask(() => app?.receive(message)),
    onEnd: () => queueMicrotask(() => app?.closed()),
  });
  connections.push(connection);
  app = new App(as, home, (message) => queueMicrotask(() => connection.receive(message)));
  return app;
}
async function connected(...args: Parameters<typeof connect>): Promise<App> {
  const app = connect(...args);
  await app.until(() => app.mux !== undefined);
  return app;
}

describe('who comes in', () => {
  test('an app with the key learns what it may use, but no address', async () => {
    const app = await connected();
    app.mux.post(Frame.SERVICES, 0);
    await app.until(() => app.has(0, Frame.SERVICES));
    expect(app.json(0, Frame.SERVICES)).toEqual({
      services: [{ id: 's', name: 'Ollama', classes: ['llm::ollama'] }],
    });
    expect(connections[0]?.link?.name).toBe('Notes');
  });

  test('a wrong key, an unknown link and another home get the same: nothing', async () => {
    const wrongKey = { ...link, key: randomBytes(32).toString('base64url') };
    for (const [as, home] of [
      [wrongKey, homeId],
      [{ ...link, id: id() }, homeId],
      [link, new Uint8Array(16)],
    ] as const) {
      const app = connect(as, home);
      await app.until(() => app.ended);
      expect(app.mux).toBeUndefined();
      expect(connections.at(-1)?.link).toBeUndefined();
    }
  });

  test('a recording of the first message opens nothing', async () => {
    const said: Uint8Array[] = [];
    const listen = () =>
      new Connection({
        noise,
        homeId,
        content: () => content,
        budget,
        forwarder,
        onAsk: () => {},
        send: () => {},
        onEnd: () => {},
      });
    const first = listen();
    new App(link, homeId, (message) => said.push(message));
    first.receive(said[0] ?? new Uint8Array());
    const second = listen();
    second.receive(said[0] ?? new Uint8Array());
    second.receive(said[0] ?? new Uint8Array());
    connections.push(first, second);
    await Bun.sleep(50);
    expect(local.seen).toEqual([]);
  });

  test('two apps with one link do not touch each other', async () => {
    const [one, two] = [await connected(), await connected()];
    await one.request(1, { path: '/one' });
    connections[0]?.end();
    await one.until(() => one.ended);
    await two.request(1, { path: '/two' });
    expect((await two.answer(1)).text).toContain('/two');
  });
});

describe('a request', () => {
  test('arrives as it was sent, below the address, with the key of the service', async () => {
    content.services[0] = {
      ...(content.services[0] as Content['services'][0]),
      address: `${local.url}/v1`,
      header: { name: 'Authorization', value: 'Bearer its-own' },
    };
    const app = await connected();
    const body = new Uint8Array(randomBytes(300_000));
    await app.request(
      1,
      {
        method: 'POST',
        path: '/chat?x=1',
        headers: [
          ['content-type', 'application/json'],
          ['origin', 'https://app.example'],
          ['cookie', 'a=b'],
          ['authorization', 'Bearer of-the-app'],
        ],
      },
      body,
    );
    expect((await app.answer(1)).status).toBe(200);
    const [seen] = local.seen;
    expect(seen).toMatchObject({ method: 'POST', url: '/v1/chat?x=1' });
    expect(Buffer.from(seen?.body ?? []).equals(body)).toBe(true);
    expect(seen?.headers).toMatchObject({
      'content-type': 'application/json',
      'content-length': '300000',
      authorization: 'Bearer its-own',
      host: new URL(local.url).host,
    });
    for (const name of ['origin', 'cookie', 'transfer-encoding']) {
      expect(seen?.headers).not.toHaveProperty(name);
    }
    expect(budget.left).toBe(new Budget().left);
  });

  test.each(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s works', async (method) => {
    const app = await connected();
    await app.request(1, { method });
    expect((await app.answer(1)).status).toBe(200);
    expect(local.seen[0]?.method).toBe(method);
  });

  test('redirects, empty and compressed answers', async () => {
    const app = await connected();
    await app.request(1, { path: '/redirect' });
    await app.request(2, { path: '/empty' });
    await app.request(3, { path: '/packed' });
    const redirect = await app.answer(1);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.location).toBe('http://10.0.0.1/');
    expect(await app.answer(2)).toMatchObject({ status: 204, text: '' });
    const packed = await app.answer(3);
    expect(packed.text).toBe('unpacked');
    expect(packed.headers).not.toHaveProperty('content-encoding');
    expect(packed.headers).not.toHaveProperty('content-length');
  });

  test('what goes wrong has a name', async () => {
    const app = await connected();
    await app.request(1, { service: 'o' });
    await app.request(2, { service: 'made up' });
    await app.request(3, { path: '/../x' });
    await app.request(4, { path: '/..%2fx' });
    await app.request(5, { method: 'TRACE' });
    await app.request(6, { headers: [['bad name', 'x']] });
    await app.request(7, { path: '/big-head' });
    other.stop();
    content.services[0] = {
      ...(content.services[0] as Content['services'][0]),
      address: other.url,
    };
    const codes = [];
    for (const stream of [1, 2, 3, 4, 5, 6, 7]) codes.push((await app.answer(stream)).error);
    // The address has no path, so the first of the two stays where it is.
    expect(codes).toEqual([
      'not_linked',
      'not_linked',
      undefined,
      'bad_request',
      'bad_request',
      'bad_request',
      'too_large',
    ]);
    const late = await connected();
    await late.request(1, {});
    expect((await late.answer(1)).error).toBe('service_unreachable');
    expect(other.seen).toEqual([]);
  });

  test('an answer arrives piece by piece, and stops at the service when the app has enough', async () => {
    const app = await connected();
    await app.request(1, { path: '/ticks' });
    await app.until(() => app.content(1).toString().includes('tick 3'));
    expect(app.types(1)[0]).toBe(Frame.HEAD);
    expect(app.has(1, Frame.END)).toBe(false);
    app.mux.post(Frame.ABORT, 1);
    app.mux.drop(1);
    await app.until(() => local.seen[0]?.ended === true);
  });

  test('is ended before its answer too', async () => {
    const app = await connected();
    await app.request(1, { path: '/never' });
    await app.until(() => local.seen.length === 1);
    app.mux.post(Frame.ABORT, 1);
    await app.until(() => local.seen[0]?.ended === true);
  });

  test('a reader that stops holds its service back, and nobody else', async () => {
    const app = await connected();
    app.reads = false;
    await app.request(1, { path: '/big' });
    await Bun.sleep(300);
    expect(app.content(1).length).toBeLessThanOrEqual(256 * 1024);
    expect(local.seen[0]?.sent).toBeLessThan(200);
    await app.request(2, { path: '/small' });
    expect((await app.answer(2)).status).toBe(200);
  });

  test('100 MB come whole', async () => {
    const app = await connected();
    await app.request(1, { path: '/big' });
    await app.until(() => app.has(1, Frame.END));
    expect(app.content(1).length).toBe(1600 * 65_536);
  });

  test('more than 64 MiB are refused', async () => {
    const app = await connected();
    void app.request(1, { method: 'POST' }, new Uint8Array(64 * 1024 * 1024 + 1));
    expect((await app.answer(1)).error).toBe('too_large');
    expect(local.seen).toEqual([]);
    expect(budget.left).toBe(new Budget().left);
  });

  test('all apps together cannot fill the memory', async () => {
    budget.left = 100_000;
    const app = await connected();
    void app.request(1, { method: 'POST' }, new Uint8Array(100_001));
    expect((await app.answer(1)).error).toBe('too_large');
    expect(budget.left).toBe(100_000);
  });

  test('tiny pieces count with what they take, not with what they say', async () => {
    const app = await connected();
    app.start(Frame.OPEN, 1, { service: 's', method: 'POST', path: '/', headers: [] });
    const before = budget.left;
    for (let i = 0; i < 1000; i++) await app.mux.data(Frame.DATA, 1, new Uint8Array(1));
    await app.until(() => before - budget.left >= 1000 * 512);
    app.mux.post(Frame.END, 1);
    expect((await app.answer(1)).status).toBe(200);
    expect(budget.left).toBe(before);
  });

  test('the 129th at the same time is refused', async () => {
    const app = await connected();
    for (let stream = 1; stream <= 129; stream++) await app.request(stream, { path: '/never' });
    expect((await app.answer(129)).error).toBe('too_many');
    expect(app.types(128)).toEqual([]);
  });
});

describe('a WebSocket', () => {
  test('carries text and binary, long and empty, in order', async () => {
    const app = await connected();
    app.socket(1);
    await app.until(() => app.has(1, Frame.WS_READY));
    const long = new Uint8Array(randomBytes(10 * 1024 * 1024));
    await app.say(1, 'Grüße');
    await app.say(1, '');
    await app.say(1, long);
    await app.say(1, 'last');
    await app.until(() => app.messages(1).length === 4);
    const [first, second, third, fourth] = app.messages(1);
    expect([first, second, fourth]).toEqual(['Grüße', '', 'last']);
    expect(Buffer.from(third as Uint8Array).equals(long)).toBe(true);
    expect(local.seen[0]?.headers).not.toHaveProperty('origin');
  });

  test('agrees on a protocol and brings the key of the service', async () => {
    content.services[0] = {
      ...(content.services[0] as Content['services'][0]),
      header: { name: 'X-Key', value: 'its own' },
    };
    const app = await connected();
    app.socket(1, ['synthetic.v1', 'synthetic.v2']);
    await app.until(() => app.has(1, Frame.WS_READY));
    expect(app.json(1, Frame.WS_READY)).toEqual({ protocol: 'synthetic.v1' });
    expect(local.seen[0]?.headers['x-key']).toBe('its own');
  });

  test('closes with code and reason, both ways', async () => {
    const app = await connected();
    app.socket(1);
    app.socket(2);
    await app.until(() => app.has(1, Frame.WS_READY) && app.has(2, Frame.WS_READY));
    await app.say(1, 'before');
    await app.say(1, 'bye');
    await app.until(() => app.has(1, Frame.WS_CLOSE));
    expect(app.types(1)).toEqual([Frame.WS_READY, Frame.WS_DATA, Frame.WS_CLOSE]);
    expect(app.json(1, Frame.WS_CLOSE)).toEqual({ code: 4001, reason: 'as asked' });

    app.mux.post(Frame.WS_CLOSE, 2, new TextEncoder().encode('{"code":3005,"reason":"enough"}'));
    await app.until(() => app.has(2, Frame.WS_CLOSE));
    expect(app.json(2, Frame.WS_CLOSE)).toEqual({ code: 3005, reason: 'enough' });
    expect(local.sockets).toContain('3005 enough');
  });

  test('is refused by a service that has none, or without one', async () => {
    const app = await connected();
    app.socket(1, [], '/plain');
    app.socket(2, [], '/..%2fsocket');
    expect((await app.answer(1)).error).toBe('service_unreachable');
    expect((await app.answer(2)).error).toBe('bad_request');
  });

  test('unfinished messages count for all apps together', async () => {
    const app = await connected();
    app.socket(1);
    await app.until(() => app.has(1, Frame.WS_READY));
    const before = budget.left;
    const part = () => app.mux.data(Frame.WS_DATA, 1, new Uint8Array(1), () => 0);
    for (let i = 0; i < 100; i++) await part();
    await app.until(() => before - budget.left >= 100 * 512);
    app.say(1, 'end');
    await app.until(() => app.messages(1).length === 1);
    expect(budget.left).toBe(before);

    await part();
    await app.until(() => budget.left < before);
    app.mux.post(Frame.ABORT, 1);
    await app.until(() => budget.left === before);

    budget.left = 100;
    app.socket(3);
    await app.until(() => app.has(3, Frame.WS_READY));
    await app.mux.data(Frame.WS_DATA, 3, new Uint8Array(1), () => 0);
    await app.until(() => app.has(3, Frame.ERROR));
    expect(app.json(3, Frame.ERROR)).toEqual({ code: 'too_large' });
    expect(budget.left).toBe(100);
  });

  test('a message above 16 MiB ends it, from either side', async () => {
    const app = await connected();
    app.socket(1);
    app.socket(2);
    await app.until(() => app.has(1, Frame.WS_READY) && app.has(2, Frame.WS_READY));
    void app.say(1, new Uint8Array(16 * 1024 * 1024 + 1));
    void app.say(2, 'too much');
    expect((await app.answer(1)).error).toBe('too_large');
    expect((await app.answer(2)).error).toBe('too_large');
  });

  test('a reader that stops gets everything later', async () => {
    const app = await connected();
    app.reads = false;
    app.socket(1);
    await app.until(() => app.has(1, Frame.WS_READY));
    await app.say(1, 'flood');
    await Bun.sleep(200);
    const held = app.got.get(1)?.filter(({ type }) => type === Frame.WS_DATA) ?? [];
    expect(held.length).toBeLessThan(10);
    app.reads = true;
    for (const { payload } of held) app.mux.took(1, payload.length);
    await app.until(() => app.messages(1).length === 200);
    expect(app.messages(1).map((message) => message[0])).toEqual([...Array(200).keys()]);
  });

  test('ends at the service when the app is gone', async () => {
    const app = await connected();
    app.socket(1);
    await app.until(() => app.has(1, Frame.WS_READY));
    connections[0]?.end();
    await app.until(() => local.sockets.length === 1);
  });
});

describe('after a change', () => {
  test('an app that was removed, or lost a service, is out at once', async () => {
    for (const change of [
      () => {
        content.links = [];
      },
      () => {
        content.links = [{ ...link, services: [] }];
      },
      () => {
        content.services = content.services.filter(({ id }) => id !== 's');
      },
    ]) {
      content.links = [link];
      const app = await connected();
      await app.request(1, { path: '/ticks' });
      await app.until(() => app.content(1).length > 0);
      change();
      connections.at(-1)?.review();
      await app.until(() => app.ended && local.seen.at(-1)?.ended === true);
    }
  });

  test('others stay', async () => {
    const app = await connected();
    content.links = [link, { ...link, id: id() }];
    content.services = [
      ...content.services,
      { id: 'n', name: 'New', address: other.url, classes: [] },
    ];
    connections[0]?.review();
    await app.request(1, {});
    expect((await app.answer(1)).status).toBe(200);
  });
});

describe('the proxy', () => {
  const api = 'https://api.example.com';
  const approve = (...origins: string[]) => {
    link = { ...link, targets: origins.map((origin) => ({ origin, approved: true })) };
    content.links = [link];
  };
  const call = async (app: App, stream: number, url: string, more = {}, body?: Uint8Array) => {
    app.start(Frame.TARGET_OPEN, stream, { method: 'GET', url, headers: [], ...more });
    if (body) await app.mux.data(Frame.DATA, stream, body);
    app.mux.post(Frame.END, stream);
    return app.answer(stream);
  };
  const ask = async (app: App, stream: number, origin: string) => {
    app.mux.post(Frame.TARGET_ASK, stream, writeJson({ origin }));
    await app.until(() => app.has(stream, Frame.TARGET_ASK) || app.has(stream, Frame.ERROR));
    return app.json(stream, Frame.TARGET_ASK) ?? app.json(stream, Frame.ERROR);
  };

  test('makes a call to an approved address, without what is about the browser', async () => {
    approve(api);
    internet = () =>
      new Response('made', { status: 201, headers: { 'X-Kind': 'a', 'Set-Cookie': 'b=c' } });
    const headers = [
      ['authorization', 'Bearer of-the-app'],
      ['cookie', 'a=b'],
      ['origin', 'https://app.example'],
    ];
    const app = await connected();
    const body = new TextEncoder().encode('synthetic');
    const answer = await call(app, 1, `${api}/v1/chat?x=1`, { method: 'POST', headers }, body);
    expect(answer).toMatchObject({ status: 201, text: 'made', headers: { 'x-kind': 'a' } });
    expect(answer.headers).not.toHaveProperty('set-cookie');
    const [seen] = calls;
    expect(seen).toMatchObject({ method: 'POST' });
    expect(seen?.url.href).toBe(`${api}/v1/chat?x=1`);
    expect(Buffer.from(seen?.body as Uint8Array).toString()).toBe('synthetic');
    expect(Object.fromEntries(seen?.headers ?? [])).toEqual({
      authorization: 'Bearer of-the-app',
      'accept-encoding': 'identity',
    });
    expect(budget.left).toBe(new Budget().left);
  });

  test('goes nowhere else: not asked, only asked, of another app, not https', async () => {
    approve(api);
    link.targets.push({ origin: 'https://waiting.example', approved: false });
    const other = { ...link, id: id(), targets: [{ origin: 'https://o.example', approved: true }] };
    content.links = [link, other];
    const app = await connected();
    const codes = [];
    for (const [i, url] of [
      'https://waiting.example/',
      'https://o.example/',
      `${api}:8443/`,
      'http://api.example.com/',
      'https://user@api.example.com/',
      local.url,
      'nonsense',
    ].entries()) {
      codes.push((await call(app, i + 1, url)).error);
    }
    expect(codes).toEqual([
      'target_not_approved',
      'target_not_approved',
      'target_not_approved',
      ...Array(4).fill('bad_request'),
    ]);
    expect(calls).toEqual([]);
  });

  test('any public address, once that is allowed', async () => {
    approve('*');
    const app = await connected();
    expect((await call(app, 1, 'https://somewhere.example/')).status).toBe(200);
    expect(await ask(app, 2, 'https://else.example')).toEqual({ status: 'approved' });
    expect(content.links[0]?.targets).toHaveLength(1);
  });

  test('a redirect is for the app to follow', async () => {
    approve(api);
    internet = () => new Response(null, { status: 307, headers: { Location: '/there' } });
    const answer = await call(await connected(), 1, `${api}/here`);
    expect(answer).toMatchObject({ status: 307, headers: { location: '/there' } });
  });

  test('an answer that is none does not end what else the app does', async () => {
    approve(api);
    const app = await connected();
    for (const [stream, status] of [
      [1, 999],
      [2, 101],
    ] as const) {
      internet = () => Object.defineProperty(new Response('x'), 'status', { value: status });
      expect((await call(app, stream, api)).error).toBe('target_unreachable');
    }
    expect(calls.map(({ signal }) => signal.aborted)).toEqual([true, true]);
  });

  test('says what went wrong', async () => {
    approve(api);
    const app = await connected();
    internet = () => Promise.reject(new NotAllowed('10.0.0.1'));
    expect((await call(app, 1, api)).error).toBe('target_blocked');
    internet = () => Promise.reject(new Unreachable('No answer'));
    expect((await call(app, 2, api)).error).toBe('target_unreachable');
    expect((await call(app, 3, api, { headers: [['bad name', 'x']] })).error).toBe('bad_request');
  });

  test('keeps what an app asks for until somebody answers, at most 20', async () => {
    const app = await connected();
    expect(await ask(app, 1, api)).toEqual({ status: 'waiting' });
    expect(await ask(app, 2, `${api}/`)).toEqual({ status: 'waiting' });
    expect(content.links[0]?.targets).toEqual([{ origin: api, approved: false }]);
    for (const [i, bad] of [`${api}/path`, 'http://a.example', 'https://10.0.0.1'].entries()) {
      expect(await ask(app, 10 + i, bad)).toEqual({ code: 'bad_request' });
    }
    for (let i = 0; i < 19; i++) await ask(app, 20 + i, `https://n${i}.example`);
    expect(await ask(app, 50, 'https://more.example')).toEqual({ code: 'too_many_waiting' });
    expect(await ask(app, 51, api)).toEqual({ status: 'waiting' });
    // Asking has not cut the line.
    expect(app.ended).toBe(false);
    approve(api);
    connections[0]?.review();
    expect(await ask(app, 52, api)).toEqual({ status: 'approved' });
    expect((await call(app, 53, api)).status).toBe(200);
  });

  test('an address that is taken back ends what runs there', async () => {
    approve(api, 'https://b.example');
    let left = false;
    internet = ({ signal }) => {
      signal.addEventListener('abort', () => {
        left = true;
      });
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) }));
    };
    const app = await connected();
    app.start(Frame.TARGET_OPEN, 1, { method: 'GET', url: api, headers: [] });
    app.mux.post(Frame.END, 1);
    await app.until(() => app.content(1).length === 3);
    approve('https://b.example');
    connections[0]?.review();
    await app.until(() => app.ended && left);
  });
});

test('whoever breaks the rules is out', async () => {
  const app = await connected();
  app.mux.post(Frame.END, 1);
  await app.request(2, {});
  expect((await app.answer(2)).status).toBe(200);
  await app.request(3, { path: '/never' });
  app.mux.post(Frame.END, 3);
  await app.until(() => app.ended);
});

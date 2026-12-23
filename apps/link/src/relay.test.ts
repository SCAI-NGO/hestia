// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { connect as connectTcp } from 'node:net';
import { Relay as Kind, type LinkAccess, packRelay, unpackRelay } from 'hestia-protocol';
import type { Core } from './core.ts';
import { Relay } from './relay.ts';

const appOrigin = 'https://app.example';

class FakeCore implements Core {
  readonly homes: Record<string, string> = { 'cred-1': 'home-1', 'cred-2': 'home-2' };
  readonly apps: Record<string, LinkAccess> = {
    token: this.#access('home-1'),
    'other-token': this.#access('home-2'),
  };
  reachable = true;
  /** How long it thinks. */
  delay = 0;

  #access(...ids: string[]): LinkAccess {
    return {
      origin: appOrigin,
      expiresAt: 1000,
      homes: ids.map((id) => ({ id, name: id, online: true })),
    };
  }
  async app(token: string) {
    if (!this.reachable) throw new Error('down');
    return this.apps[token] ?? null;
  }
  async home(credential: string) {
    if (!this.reachable) throw new Error('down');
    await Bun.sleep(this.delay);
    const id = this.homes[credential];
    return id ? { id } : null;
  }
}

/** A socket that keeps what it hears. */
class Caller {
  readonly socket: WebSocket;
  readonly texts: string[] = [];
  readonly messages: Uint8Array[] = [];
  readonly closed: Promise<number>;
  #heard: (() => void) | undefined;

  constructor(path: string, origin?: string) {
    this.socket = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, {
      headers: origin ? { Origin: origin } : {},
    });
    this.socket.binaryType = 'arraybuffer';
    this.socket.onmessage = ({ data }) => {
      if (typeof data === 'string') this.texts.push(data);
      else this.messages.push(new Uint8Array(data));
      this.#heard?.();
    };
    this.closed = new Promise((resolve) => {
      this.socket.onclose = ({ code }) => resolve(code);
    });
  }
  async say(message: object | Uint8Array): Promise<this> {
    if (this.socket.readyState === WebSocket.CONNECTING)
      await new Promise((resolve) => {
        this.socket.onopen = resolve;
      });
    this.socket.send(
      message instanceof Uint8Array ? new Uint8Array(message) : JSON.stringify(message),
    );
    return this;
  }
  async until(done: () => boolean): Promise<this> {
    while (!done())
      await new Promise<void>((resolve) => {
        this.#heard = resolve;
      });
    return this;
  }
  ready() {
    return this.until(() => this.texts.includes('{"ok":true}'));
  }
}

let core: FakeCore;
let relay: Relay;
let server: ReturnType<typeof serve>;
let time: number;
const serve = () => Bun.serve({ port: 0, fetch: relay.fetch, websocket: relay.websocket });
beforeEach(() => {
  time = 0;
  core = new FakeCore();
  relay = new Relay(core, () => time);
  server = serve();
});
afterEach(() => server.stop(true));

const dial = async (credential = 'cred-1') =>
  (await new Caller('/link/connect').say({ credential })).ready();
const knock = (token = 'token', home = 'home-1', origin: string | undefined = appOrigin) =>
  new Caller('/api/v1/link/connect', origin).say({ token, home });
const connect = async (...args: Parameters<typeof knock>) => (await knock(...args)).ready();
const bytes = (...values: number[]) => Uint8Array.from(values);

test('passes on what both sides say, unchanged, in order and to the right one', async () => {
  const home = await dial();
  const [one, two] = [await connect(), await connect()];
  await one.say(bytes(1, 1));
  await one.say(bytes(1, 2));
  await two.say(bytes(2, 1));
  await home.until(() => home.messages.length === 5);
  const heard = home.messages.map(unpackRelay);
  expect(heard.slice(0, 2).map(({ kind }) => kind)).toEqual([Kind.OPENED, Kind.OPENED]);
  const [first = 0, second = 0] = heard.map(({ connection }) => connection);
  expect(heard.filter(({ kind }) => kind === Kind.DATA)).toEqual([
    { kind: Kind.DATA, connection: first, content: bytes(1, 1) },
    { kind: Kind.DATA, connection: first, content: bytes(1, 2) },
    { kind: Kind.DATA, connection: second, content: bytes(2, 1) },
  ]);

  await home.say(packRelay(Kind.DATA, second, bytes(9)));
  await two.until(() => two.messages.length === 1);
  expect(two.messages).toEqual([bytes(9)]);
  expect(one.messages).toEqual([]);
});

test('tells the home when an app leaves, and lets the home end a connection', async () => {
  const home = await dial();
  const one = await connect();
  const two = await connect();
  one.socket.close();
  await home.until(() => home.messages.length === 3);
  expect(unpackRelay(home.messages[2] ?? bytes())).toMatchObject({
    kind: Kind.CLOSED,
    connection: 1,
  });
  await home.say(packRelay(Kind.CLOSED, 2));
  expect(await two.closed).toBe(1000);
});

describe('refuses', () => {
  test('an unknown credential', async () => {
    const home = await new Caller('/link/connect').say({ credential: 'made up' });
    expect(await home.closed).toBe(4401);
  });

  test('an unknown token, and a page of another origin', async () => {
    await dial();
    expect(await (await knock('made up')).closed).toBe(4401);
    expect(await (await knock('token', 'home-1', 'https://evil.example')).closed).toBe(4401);
  });

  test('a home of somebody else, and one that is offline', async () => {
    await dial();
    expect(await (await knock('token', 'home-2')).closed).toBe(4403);
    expect(await (await knock('other-token', 'home-2')).closed).toBe(4404);
  });

  test('content before a word of who it is', async () => {
    const home = await dial();
    const app = await new Caller('/api/v1/link/connect', appOrigin).say(bytes(1));
    expect(await app.closed).toBe(4401);
    expect(home.messages).toEqual([]);
  });

  test('words that are none', async () => {
    expect(await (await new Caller('/link/connect').say({ hello: 1 })).closed).toBe(1013);
  });

  test('silence, after five seconds', async () => {
    expect(await new Caller('/link/connect').closed).toBe(4401);
  }, 8000);

  test('nobody because core takes its time', async () => {
    core.delay = 5500;
    const home = await new Caller('/link/connect').say({ credential: 'cred-1' });
    expect(await Promise.race([home.ready().then(() => 'in'), home.closed])).toBe('in');
  }, 8000);

  test('the 65th app of a home, until one leaves', async () => {
    await dial();
    const apps = await Promise.all(Array.from({ length: 64 }, () => connect()));
    expect(await (await knock()).closed).toBe(4429);
    apps[0]?.socket.close();
    await apps[0]?.closed;
    await connect();
  });

  test('ordinary requests', async () => {
    const at = `http://127.0.0.1:${server.port}`;
    expect((await fetch(`${at}/link/connect`)).status).toBe(426);
    expect((await fetch(`${at}/else`)).status).toBe(404);
    expect((await fetch(`${at}/healthz`)).status).toBe(200);
  });
});

test('a program that is no browser may connect without an origin', async () => {
  await dial();
  await (await new Caller('/api/v1/link/connect').say({ token: 'token', home: 'home-1' })).ready();
});

describe('looks again every 30 seconds', () => {
  test('and ends an app whose access is gone, but not the others', async () => {
    const home = await dial();
    core.apps.second = core.apps.token as LinkAccess;
    const [gone, stays] = [await connect(), await connect('second')];
    delete core.apps.token;
    await relay.check();
    expect(await gone.closed).toBe(4401);
    await stays.say(bytes(7));
    await home.until(() => home.messages.length === 4);
  });

  test('and ends a home that was removed, and its apps', async () => {
    const home = await dial();
    const app = await connect();
    delete core.homes['cred-1'];
    await relay.check();
    expect(await home.closed).toBe(4401);
    expect(await app.closed).toBe(4404);
  });

  test('and ends an app whose token has run out, unless it has sent a new one', async () => {
    await dial();
    core.apps.fresh = { ...(core.apps.token as LinkAccess), expiresAt: 2000 };
    const [late, renewed] = [await connect(), await connect()];
    await renewed.say({ token: 'fresh' });
    // The relay takes its messages in order, so once this has come through, so has the token.
    await Bun.sleep(20);
    time = 1_000_000;
    await relay.check();
    expect(await late.closed).toBe(4401);
    expect(renewed.socket.readyState).toBe(WebSocket.OPEN);
  });

  test('but ends nobody because core is away', async () => {
    const home = await dial();
    const app = await connect();
    core.reachable = false;
    await relay.check();
    await app.say(bytes(1));
    await home.until(() => home.messages.length === 2);
    expect(await (await knock()).closed).toBe(1013);
  });
});

test('a home that comes back takes the place of its old line', async () => {
  const old = await dial();
  const app = await connect();
  const home = await dial();
  expect(await old.closed).toBe(4409);
  expect(await app.closed).toBe(4404);
  await connect();
  await home.until(() => home.messages.length === 1);
});

test('says on every line that it is alive', async () => {
  const home = await dial();
  const app = await connect();
  relay.tick();
  await home.until(() => home.texts.at(-1) === '.');
  await app.until(() => app.texts.at(-1) === '.');
});

test('an app that stops reading is cut off, and nobody else notices', async () => {
  const home = await dial();
  const socket = connectTcp({ port: server.port ?? 0, host: '127.0.0.1' });
  const hello = JSON.stringify({ token: 'token', home: 'home-1' });
  socket.write(
    `GET /api/v1/link/connect HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${btoa('0123456789abcdef')}\r\n\r\n`,
  );
  await new Promise((resolve) => socket.once('data', resolve));
  // A text message, masked with zeros.
  socket.write(Buffer.from([0x81, 0x80 | hello.length, 0, 0, 0, 0, ...Buffer.from(hello)]));
  await home.until(() => home.messages.length === 1);
  socket.pause();

  const other = await connect();
  const gone = () =>
    home.messages.map(unpackRelay).some((m) => m.kind === Kind.CLOSED && m.connection === 1);
  for (let n = 0; n < 400 && !gone(); n++) {
    await home.say(packRelay(Kind.DATA, 1, new Uint8Array(65_535)));
    await Bun.sleep(1);
  }
  await home.until(gone);
  await home.say(packRelay(Kind.DATA, 2, bytes(5)));
  await other.until(() => other.messages.length === 1);
  socket.destroy();
});

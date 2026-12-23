// SPDX-License-Identifier: Apache-2.0

// Against the real server, handed in as `fetch`. hestia-core (AGPL) is for the tests only and never shipped.
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  setSystemTime,
  spyOn,
  test,
} from 'bun:test';
import { endGrant } from 'hestia-core/src/oauth/tokens.ts';
import { invite, join } from 'hestia-core/src/people/testing.ts';
import { cookieFrom, origin as server, TestServer } from 'hestia-core/src/testing.ts';
import { ApproveResponse, limits, requestBytes, type WriteItem } from 'hestia-protocol';
import * as v from 'valibot';
import { connectionOf } from './client.ts';
import { HestiaError, type HestiaOptions, type TokenStore } from './index.ts';

// Signing in and what goes over the wire, so without the vault. How an app sees it is in tests/.
type Hestia = ReturnType<typeof connectionOf>;

const appUrl = 'https://notes.example/app';
const minutes = 60_000;

/** The browser's address bar and history, as far as the SDK uses them. */
class FakePage {
  url = new URL(appUrl);
  /** Where the app has sent the person. */
  left: URL | null = null;
  replaced = 0;

  readonly location = (() => {
    const page = this;
    return {
      get href() {
        return page.url.href;
      },
      get origin() {
        return page.url.origin;
      },
      get pathname() {
        return page.url.pathname;
      },
      get search() {
        return page.url.search;
      },
      get hash() {
        return page.url.hash;
      },
      assign: (url: string) => {
        page.left = new URL(url);
      },
    };
  })();
  readonly history = {
    state: { kept: true },
    replaceState: (state: unknown, _: string, url: string) => {
      expect(state).toBe(this.history.state);
      this.url = new URL(url, this.url);
      this.replaced++;
    },
  };
}

class MemoryStore implements TokenStore {
  readonly entries = new Map<string, unknown>();
  async get(key: string) {
    return structuredClone(this.entries.get(key));
  }
  async set(key: string, value: unknown) {
    this.entries.set(key, structuredClone(value));
  }
  async delete(key: string) {
    this.entries.delete(key);
  }
}

/** Web Locks as several tabs share them: whoever asks for a name waits for all who asked before. */
class FakeLocks {
  readonly #last = new Map<string, Promise<unknown>>();
  readonly names: string[] = [];
  request = ((name: string, work: () => unknown) => {
    this.names.push(name);
    const result = (this.#last.get(name) ?? Promise.resolve()).then(work);
    this.#last.set(
      name,
      result.catch(() => {}),
    );
    return result;
  }) as LockManager['request'];
}

interface Call {
  readonly path: string;
  readonly body: string;
}

let core: TestServer;
let cookie: string;
let page: FakePage;
let store: MemoryStore;
let locks: FakeLocks;
let calls: Call[];
/** Stands in for the server when it returns an answer or throws. */
let intercept: (call: Call) => Response | undefined | Promise<Response | undefined>;

/** The server as a browser on the app's page reaches it: an answer without CORS headers stays hidden. */
const browserFetch = (async (url: string, init: RequestInit) => {
  const target = new URL(url);
  const own = target.origin === server;
  const call = { path: own ? target.pathname : url, body: String(init.body ?? '') };
  calls.push(call);
  if (!own) throw new TypeError('Failed to fetch');
  const instead = await Promise.race([
    intercept(call),
    new Promise<never>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    }),
  ]);
  if (instead) return instead;
  const headers = new Headers(init.headers);
  headers.set('Origin', new URL(appUrl).origin);
  const response = await core.request(target.pathname + target.search, { ...init, headers });
  if (!response.headers.has('Access-Control-Allow-Origin')) throw new TypeError('Failed to fetch');
  return response;
}) as typeof fetch;

/** One tab of the app. */
const open = (options: Partial<Omit<HestiaOptions, 'collections' | 'passkeys'>> = {}): Hestia =>
  connectionOf({
    server,
    app: { name: 'Notes', domain: 'example.notes' },
    scopes: ['records'],
    store,
    locks,
    fetch: browserFetch,
    ...options,
  });

/** What the person decides on Hestia's page. Returns the address they are sent back to. */
async function decide(approve = true): Promise<URL> {
  const query = Object.fromEntries(page.left?.searchParams ?? []);
  const body = { ...query, approve, otherOrigins: [] };
  const response = await core.post('/oauth/approve', body, { Cookie: cookie });
  return new URL(v.parse(ApproveResponse, await response.json()).redirect);
}

async function connect(hestia = open()): Promise<Hestia> {
  await hestia.signIn();
  page.url = await decide();
  expect(await hestia.completeSignIn()).toBe('signed-in');
  return hestia;
}

async function failure(work: Promise<unknown> | (() => unknown)): Promise<HestiaError> {
  const error = await (typeof work === 'function' ? (async () => work())() : work).then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HestiaError);
  return error as HestiaError;
}

const count = (path: string, text = '') =>
  calls.filter((call) => call.path === path && call.body.includes(text)).length;
const refreshes = () => count('/oauth/token', 'grant_type=refresh_token');
const registrations = () => count('/oauth/register');
const endEveryGrant = () => {
  const grants = core.control.query<{ id: string }, []>('SELECT id FROM grants').all();
  for (const { id } of grants) endGrant(core.control, id, Math.floor(core.time / 1000));
};
/** Lets the time pass for the server and for the app. */
const pass = (ms: number) => {
  core.time += ms;
  setSystemTime(new Date(core.time));
};

const id = (n: number) => Buffer.alloc(16, n).toString('base64url');
const item = (n: number, changes: Partial<WriteItem> = {}): WriteItem => ({
  collection: id(1),
  id: id(n),
  base: 0,
  rev: 1,
  deleted: false,
  envelope: 1,
  body: Buffer.from(`body ${n}`).toString('base64url'),
  ...changes,
});
const ref = (n: number) => ({ collection: id(1), id: id(n) });

beforeEach(async () => {
  core = new TestServer();
  setSystemTime(new Date(core.time));
  cookie = cookieFrom(await core.setUp());
  page = new FakePage();
  store = new MemoryStore();
  locks = new FakeLocks();
  calls = [];
  intercept = () => undefined;
  Object.assign(globalThis, { location: page.location, history: page.history });
});
afterEach(() => {
  mock.restore();
  setSystemTime();
  core.stop();
  for (const name of ['location', 'history']) Reflect.deleteProperty(globalThis, name);
});

test('signs in, writes and reads', async () => {
  const hestia = open();
  expect(await hestia.signedIn()).toBe(false);
  await hestia.signIn();
  expect(page.left?.origin).toBe(server);
  expect(page.left?.pathname).toBe('/oauth/authorize');
  expect(page.left?.searchParams.get('redirect_uri')).toBe(appUrl);
  page.url = await decide();
  // The way back loads the page anew.
  const back = open();
  expect(await back.completeSignIn()).toBe('signed-in');
  expect(await back.signedIn()).toBe(true);

  const written = await back.records.write([item(1)]);
  expect(written.results).toEqual([{ status: 'ok', seq: 1 }]);
  const read = await back.records.get([ref(2), ref(1)]);
  const { base: _, ...sent } = item(1);
  expect(read).toEqual({ epoch: written.epoch, records: [null, { ...sent, seq: 1 }] });
  expect(count('/.well-known/hestia')).toBe(2);
});

test('names the space of whoever is signed in, the same after a renewal and after signing in again', async () => {
  const hestia = open();
  expect(await hestia.space()).toBeUndefined();
  await connect(hestia);
  const mine = await hestia.space();
  expect(mine).toMatch(/^[\w-]{22}$/);
  pass(11 * minutes);
  await hestia.records.write([item(1)]);
  expect(refreshes()).toBe(1);
  expect(await hestia.space()).toBe(mine);

  await hestia.signOut();
  expect(await hestia.space()).toBeUndefined();
  await connect(hestia);
  expect(await hestia.space()).toBe(mine);
});

test('another person in the same browser has another space', async () => {
  core.stop();
  core = new TestServer({ HESTIA_GROUP: 'on' });
  setSystemTime(new Date(core.time));
  cookie = cookieFrom(await core.setUp());
  const hestia = await connect();
  const first = await hestia.space();
  await hestia.signOut();

  const { secret } = await invite(core, cookie);
  cookie = cookieFrom(await join(core, secret, 'second'));
  setSystemTime(new Date(core.time));
  await connect(hestia);
  expect(await hestia.space()).toMatch(/^[\w-]{22}$/);
  expect(await hestia.space()).not.toBe(first);
});

test('an access from an earlier version learns its space at the next question', async () => {
  const hestia = await connect();
  const mine = await hestia.space();
  const place = `tokens:${server}/example.notes`;
  const { space: _, ...older } = (await store.get(place)) as Record<string, unknown>;
  await store.set(place, older);
  expect(await hestia.space()).toBe(mine);
  expect(refreshes()).toBe(1);
});

test('a conflict is an answer, not an exception', async () => {
  const hestia = await connect();
  await hestia.records.write([item(1)]);
  const { results } = await hestia.records.write([item(1, { rev: 7 }), item(2)]);
  expect(results).toMatchObject([
    { status: 'conflict', current: { id: id(1), rev: 1 } },
    { status: 'not_written' },
  ]);
});

test('with mode each a bulk upload goes on past a conflict', async () => {
  const hestia = await connect();
  await hestia.records.write([item(1)]);
  const { results } = await hestia.records.write([item(1), item(2)], { mode: 'each' });
  expect(results.map(({ status }) => status)).toEqual(['conflict', 'ok']);
});

describe('the change feed', () => {
  test('gives what has changed, with or without the bodies', async () => {
    const hestia = await connect();
    const { epoch } = await hestia.records.write([item(1), item(2)]);
    const { base: _, ...sent } = item(2);
    expect(await hestia.records.changes({ since: 1 })).toEqual({
      epoch,
      records: [{ ...sent, seq: 2 }],
      next: 2,
      more: false,
      oldest: 0,
    });
    const { records } = await hestia.records.changes({ since: 1, bodies: false });
    expect(records).toEqual([{ ...ref(2), rev: 1, seq: 2, deleted: false }]);
  });

  test('an answer that could make a device skip something or never end is refused', async () => {
    const hestia = await connect();
    const page = { epoch: 'e', records: [], next: 5, more: false, oldest: 0 };
    const record = (seq: number) => ({ ...item(1), seq });
    for (const wrong of [
      { ...page, next: 6 },
      { ...page, next: 4 },
      { ...page, more: true },
      { ...page, records: [record(5)] },
      { ...page, records: [record(8), record(7)], next: 7 },
      { ...page, records: [record(6), record(7)], next: 8 },
    ]) {
      intercept = ({ path }) => (path.endsWith('/changes') ? Response.json(wrong) : undefined);
      const error = await failure(hestia.records.changes({ since: 5 }));
      expect(error.code).toBe('refused');
    }
  });
});

describe('coming back from Hestia', () => {
  test('completeSignIn removes code and state from the address', async () => {
    const hestia = open();
    await hestia.signIn();
    const answer = await decide();
    // As the app wrote them: neither re-encoded nor in another order.
    page.url = new URL(`${appUrl}?view=a%20b&flag&${answer.search.slice(1)}&last=1#part`);
    // The code must not stay in the address if what follows fails or takes long.
    const completing = hestia.completeSignIn();
    expect(page.url.href).toBe(`${appUrl}?view=a%20b&flag&last=1#part`);
    expect(await completing).toBe('signed-in');
  });

  test('a second completeSignIn on the same address does nothing', async () => {
    const hestia = open();
    await hestia.signIn();
    const answer = await decide();
    page.url = new URL(answer);
    expect(await hestia.completeSignIn()).toBe('signed-in');
    expect(await hestia.completeSignIn()).toBe('nothing-to-do');
    // Back, in a new page.
    page.url = new URL(answer);
    const again = open();
    expect(await again.completeSignIn()).toBe('nothing-to-do');
    expect(page.url.href).toBe(appUrl);
    expect(await again.signedIn()).toBe(true);
    await again.records.write([item(1)]);
  });

  test('an answer with the wrong state or issuer is refused', async () => {
    const hestia = open();
    for (const [name, value] of [
      ['state', 'other'],
      ['state', 'constructor'],
      ['iss', 'https://other.example'],
      ['iss', ''],
    ] as const) {
      await hestia.signIn();
      page.url = await decide();
      page.url.searchParams.set(name, value);
      expect((await failure(hestia.completeSignIn())).code).toBe('refused');
      expect(page.url.href).toBe(appUrl);
      expect(await hestia.signedIn()).toBe(false);
    }
    expect(count('/oauth/token')).toBe(0);
  });

  test('declining is an answer, and changes nothing', async () => {
    const hestia = open();
    await hestia.signIn();
    page.url = await decide(false);
    expect(await hestia.completeSignIn()).toBe('declined');
    expect(page.url.href).toBe(appUrl);
    expect(await hestia.signedIn()).toBe(false);
  });

  test('an ordinary address is left alone', async () => {
    page.url = new URL(`${appUrl}?code=7&view=list#top`);
    expect(await open().completeSignIn()).toBe('nothing-to-do');
    expect(page.replaced).toBe(0);
    expect(calls).toEqual([]);
  });

  test('parameters of the app that OAuth knows as well do no harm', async () => {
    const hestia = open({ redirectUri: `${appUrl}?token=mine&response=1` });
    await hestia.signIn();
    page.url = await decide();
    expect(await hestia.completeSignIn()).toBe('signed-in');
    expect(page.url.search).toBe('?token=mine&response=1');
  });

  test('two tabs can sign in at the same time', async () => {
    const [one, two] = [open(), open()];
    await Promise.all([one.signIn(), two.signIn()]);
    const answers = [];
    // Both in turn on the one page there is here, the second first.
    for (const tab of [two, one]) {
      await tab.signIn();
      answers.push({ tab, url: await decide() });
    }
    for (const { tab, url } of answers) {
      page.url = url;
      expect(await tab.completeSignIn()).toBe('signed-in');
    }
    await one.records.write([item(1)]);
  });

  test('after 15 minutes an answer comes too late, and nothing of it stays behind', async () => {
    const hestia = open();
    await hestia.signIn();
    const late = await decide();
    pass(15 * minutes + 1);
    page.url = late;
    expect((await failure(hestia.completeSignIn())).code).toBe('refused');
    expect(JSON.stringify([...store.entries])).not.toContain('verifier');
  });

  test('a sign-in given up leaves nothing behind once it is too old', async () => {
    await open().signIn();
    pass(14 * minutes);
    expect(await open().completeSignIn()).toBe('nothing-to-do');
    expect(JSON.stringify([...store.entries])).toContain('verifier');
    pass(minutes);
    // An ordinary page load, without an answer in the address.
    expect(await open().completeSignIn()).toBe('nothing-to-do');
    expect(JSON.stringify([...store.entries])).not.toContain('verifier');
  });

  test('a page load that changes nothing writes nothing', async () => {
    const set = spyOn(store, 'set');
    expect(await open().completeSignIn()).toBe('nothing-to-do');
    const hestia = open();
    await hestia.signIn();
    const answer = await decide();
    set.mockClear();
    // A sign-in still under way, on an ordinary page load and with another server's answer.
    expect(await open().completeSignIn()).toBe('nothing-to-do');
    page.url = answer;
    const other = open({ server: 'https://other.example' });
    expect(await other.completeSignIn()).toBe('nothing-to-do');
    expect(set).not.toHaveBeenCalled();
    expect(await hestia.completeSignIn()).toBe('signed-in');
  });

  test('while the server cannot be reached nothing is used up: a reload or a second call goes on', async () => {
    const hestia = open();
    await hestia.signIn();
    const answer = await decide();
    answer.searchParams.set('view', 'list');
    page.url = new URL(answer);
    intercept = () => {
      throw new TypeError('Failed to fetch');
    };
    // The way back loads the page anew, so the server has to be asked who it is.
    const back = open();
    for (const tab of [back, back, open()]) {
      const completing = failure(tab.completeSignIn());
      expect(page.url.search).toBe('?view=list');
      expect((await completing).code).toBe('unreachable');
      expect(page.url.href).toBe(answer.href);
    }
    intercept = () => undefined;
    expect(await open().completeSignIn()).toBe('signed-in');
    expect(page.url.search).toBe('?view=list');
    expect(count('/oauth/token')).toBe(1);
  });

  test('after a refusal, which another attempt would not change, the address stays clean', async () => {
    await open().signIn();
    page.url = await decide();
    intercept = () => Response.json({ service: 'other' });
    expect((await failure(open().completeSignIn())).code).toBe('refused');
    expect(page.url.href).toBe(appUrl);
  });

  test('the answer does not come back into an address the app has changed meanwhile', async () => {
    await open().signIn();
    page.url = await decide();
    intercept = () => {
      page.url = new URL(`${appUrl}?view=other`);
      throw new TypeError('Failed to fetch');
    };
    expect((await failure(open().completeSignIn())).code).toBe('unreachable');
    expect(page.url.href).toBe(`${appUrl}?view=other`);
  });

  test('a code is sent once, also with the page open twice and when its answer is lost', async () => {
    await open().signIn();
    const answer = await decide();
    const tabs = [open(), open()].map((tab) => {
      page.url = new URL(answer);
      return tab.completeSignIn().catch((error) => error.code);
    });
    expect((await Promise.all(tabs)).filter((result) => result === 'signed-in')).toHaveLength(1);
    expect(count('/oauth/token')).toBe(1);

    calls = [];
    await open({ store: new MemoryStore() }).signIn();
    store = new MemoryStore();
    await open().signIn();
    const lost = await decide();
    intercept = ({ path }) => {
      if (path === '/oauth/token') throw new TypeError('Failed to fetch');
      return undefined;
    };
    page.url = new URL(lost);
    expect((await failure(open().completeSignIn())).code).toBe('unreachable');
    expect(page.url.href).toBe(appUrl);
    page.url = new URL(lost);
    expect((await failure(open().completeSignIn())).code).toBe('refused');
    expect(count('/oauth/token')).toBe(1);
  });

  test('with two servers on one page each takes only its own answer', async () => {
    const other = open({ server: 'https://other.example' });
    const hestia = open();
    await hestia.signIn();
    page.url = await decide();
    const { href } = page.url;
    expect(await other.completeSignIn()).toBe('nothing-to-do');
    expect(page.url.href).toBe(href);
    expect(await hestia.completeSignIn()).toBe('signed-in');
    expect(page.url.href).toBe(appUrl);
  });
});

describe('renewing the access', () => {
  test('an expired access token is renewed without the app noticing', async () => {
    const hestia = await connect();
    pass(11 * minutes);
    await hestia.records.write([item(1)]);
    expect(refreshes()).toBe(1);
    // Known from the clock, without a wasted request.
    expect(count('/api/v1/records/batch')).toBe(1);

    // And with a clock that is behind, from the server's 401.
    core.time += 11 * minutes;
    await hestia.records.get([ref(1)]);
    expect(refreshes()).toBe(2);
    expect(count('/api/v1/records/get')).toBe(2);
  });

  test('two clients on one store renew at once: one refresh, both work', async () => {
    await connect();
    const [one, two] = [open(), open()];
    for (const wait of [() => pass(11 * minutes), () => (core.time += 11 * minutes)]) {
      calls = [];
      wait();
      await Promise.all([one.records.get([ref(1)]), two.records.get([ref(1)])]);
      expect(refreshes()).toBe(1);
    }
    expect(locks.names).toContain(`hestia-refresh:${server}/example.notes`);
  });

  test('without Web Locks the requests of one page still renew once', async () => {
    const hestia = connectionOf({
      server,
      app: { name: 'Notes', domain: 'example.notes' },
      scopes: ['records'],
      store,
      fetch: browserFetch,
    });
    await connect(hestia);
    pass(11 * minutes);
    await Promise.all([1, 2, 3].map((n) => hestia.records.get([ref(n)])));
    expect(refreshes()).toBe(1);
  });

  test('an ended session gives signed_out and forgets the tokens', async () => {
    const hestia = await connect();
    endEveryGrant();
    expect(await failure(hestia.records.get([ref(1)]))).toMatchObject({ code: 'signed_out' });
    expect(await hestia.signedIn()).toBe(false);
    expect(refreshes()).toBe(1);
    // From now on nothing is even asked.
    calls = [];
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('signed_out');
    expect(calls).toEqual([]);
    await connect(hestia);
    await hestia.records.write([item(1)]);
  });

  /** It reaches the server, but its answer does not come back. */
  const loseRenewal: typeof intercept = async ({ path, body }) => {
    if (path !== '/oauth/token') return undefined;
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    await core.postRaw(path, body, headers);
    throw new TypeError('Failed to fetch');
  };

  test('a refresh whose answer is lost is repeated at the next request', async () => {
    const hestia = await connect();
    pass(11 * minutes);
    intercept = loseRenewal;
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('unreachable');
    expect(await hestia.signedIn()).toBe(true);
    intercept = () => undefined;
    pass(1 * minutes);
    expect((await hestia.records.get([ref(1)])).records).toEqual([null]);
    expect(refreshes()).toBe(2);
  });

  test('a minute later it ends signed out, not in a loop', async () => {
    const hestia = await connect();
    pass(11 * minutes);
    intercept = loseRenewal;
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('unreachable');
    intercept = () => undefined;
    pass(1.1 * minutes);
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('signed_out');
    expect(await hestia.signedIn()).toBe(false);
    expect(refreshes()).toBe(2);
  });

  test('a renewal that hangs gives up and lets the other tabs go on', async () => {
    const [one, two] = [await connect(), open()];
    pass(11 * minutes);
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(50));
    let hung = false;
    intercept = ({ path }) => {
      if (path !== '/oauth/token' || hung) return undefined;
      hung = true;
      return new Promise(() => {});
    };
    const first = failure(one.records.get([ref(1)]));
    const second = two.records.get([ref(1)]);
    expect((await first).code).toBe('unreachable');
    // The request never arrived, so the token is still good.
    expect((await second).records).toEqual([null]);
    expect(await one.signedIn()).toBe(true);
  }, 3000);

  test('signing out while a refresh is on its way stays signed out', async () => {
    const hestia = await connect();
    pass(11 * minutes);
    intercept = async ({ path }) => {
      if (path === '/oauth/token') await hestia.signOut();
      return undefined;
    };
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('signed_out');
    expect(await hestia.signedIn()).toBe(false);
  });

  test('a new token that is refused as well is not renewed again', async () => {
    const hestia = await connect();
    intercept = ({ path }) =>
      path.startsWith('/api/')
        ? Response.json({ error: { code: 'invalid_token', message: 'No.' } }, { status: 401 })
        : undefined;
    expect(await failure(hestia.records.get([ref(1)]))).toMatchObject({
      code: 'refused',
      status: 401,
    });
    expect(refreshes()).toBe(1);
  });
});

test('signOut forgets the tokens, and ends the access on the server', async () => {
  const hestia = await connect();
  const [, copied] = [...store.entries].find(([key]) => key.startsWith('tokens:')) ?? [];
  await hestia.signOut();
  expect(count('/oauth/revoke')).toBe(1);
  expect(await hestia.signedIn()).toBe(false);
  expect(JSON.stringify([...store.entries])).not.toContain('refreshToken');
  expect((await failure(hestia.records.write([item(1)]))).code).toBe('signed_out');
  // A copy made earlier is of no use any more.
  const thief = new MemoryStore();
  await thief.set(`tokens:${server}/example.notes`, copied);
  const stolen = open({ store: thief });
  expect((await failure(stolen.records.get([ref(1)]))).code).toBe('signed_out');
  await hestia.signOut();
  expect(count('/oauth/revoke')).toBe(1);
});

test('signOut works without the server, and does not wait for it for long', async () => {
  const hestia = await connect();
  intercept = () => {
    throw new TypeError('Failed to fetch');
  };
  await hestia.signOut();
  expect(await hestia.signedIn()).toBe(false);

  intercept = () => undefined;
  const again = await connect();
  jest.useFakeTimers();
  intercept = () => new Promise(() => {});
  let done = false;
  const signingOut = again.signOut().then(() => {
    done = true;
  });
  for (let i = 0; i < 100; i++) await Promise.resolve();
  expect(await again.signedIn()).toBe(false);
  expect(done).toBe(false);
  jest.advanceTimersByTime(5000);
  await signingOut;
  jest.useRealTimers();
});

describe('when the server does not answer as it should', () => {
  test('records get two minutes, signing in and renewing 30 seconds', async () => {
    const waits: Record<string, number[]> = {};
    let last = 0;
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      last = ms;
      return timeout(ms);
    });
    intercept = ({ path }) => {
      waits[path] = [...new Set([...(waits[path] ?? []), last])];
      return undefined;
    };
    const hestia = await connect();
    pass(11 * minutes);
    await hestia.records.write([item(1)]);
    await hestia.records.get([ref(1)]);
    expect(waits).toEqual({
      '/.well-known/hestia': [30_000],
      '/.well-known/oauth-authorization-server': [30_000],
      '/oauth/register': [30_000],
      '/oauth/token': [30_000],
      '/api/v1/records/batch': [120_000],
      '/api/v1/records/get': [120_000],
    });
  });

  test('no server gives unreachable and keeps the tokens', async () => {
    const hestia = await connect();
    const answers = [
      () => {
        throw new TypeError('Failed to fetch');
      },
      () => new Response('Bad gateway', { status: 502 }),
      // The connection breaks in the middle of the answer.
      () =>
        new Response(
          new ReadableStream({ start: (controller) => controller.error(new TypeError('lost')) }),
        ),
    ];
    for (const answer of answers) {
      for (const expired of [false, true]) {
        if (expired) pass(11 * minutes);
        intercept = answer;
        expect((await failure(hestia.records.get([ref(1)]))).code).toBe('unreachable');
        expect(await hestia.signedIn()).toBe(true);
        intercept = () => undefined;
        await hestia.records.get([ref(1)]);
      }
    }
    intercept = answers[1] as () => Response;
    expect((await failure(hestia.records.get([ref(1)]))).status).toBe(502);
  });

  test('a server that was away at first is found later', async () => {
    const hestia = open();
    intercept = () => {
      throw new TypeError('Failed to fetch');
    };
    expect((await failure(hestia.signIn())).code).toBe('unreachable');
    intercept = () => undefined;
    await connect(hestia);
  });

  test('something other than Hestia is refused', async () => {
    const metadata = await (await core.get('/.well-known/oauth-authorization-server')).json();
    const answers: Record<string, () => Response>[] = [
      { '/.well-known/hestia': () => Response.json({ service: 'other' }) },
      { '/.well-known/hestia': () => new Response('<!doctype html>') },
      { '/.well-known/hestia': () => new Response('', { status: 404 }) },
      { '/.well-known/hestia': () => Response.redirect('https://www.hestia.example/', 301) },
      {
        '/.well-known/oauth-authorization-server': () =>
          Response.json({ ...metadata, issuer: 'https://other.example' }),
      },
    ];
    for (const answer of answers) {
      intercept = ({ path }) => answer[path]?.();
      expect((await failure(open().signIn())).code).toBe('refused');
      expect(page.left).toBeNull();
    }
  });

  // A server someone was talked into using must not reach the app's own page, or have its secrets sent elsewhere.
  describe('an address in its description that is not its own is refused', () => {
    const wrong = [
      'javascript:alert(1)//',
      'data:text/html,hello',
      `blob:${server}/7`,
      'https://other.example/oauth',
      `${server}.other.example/oauth`,
      `${server}:8443/oauth`,
      'http://hestia.example/oauth',
      'https://user:secret@hestia.example/oauth',
      '/oauth/relative',
      '',
      undefined,
      7,
      [`${server}/oauth`],
      // Turning this one into text throws.
      { toString: 7 },
    ];
    test.each(['authorization_endpoint', 'token_endpoint', 'registration_endpoint'])(
      '%s',
      async (endpoint) => {
        const path = '/.well-known/oauth-authorization-server';
        const metadata = await (await core.get(path)).json();
        await connect();
        for (const value of wrong) {
          page.left = null;
          calls = [];
          intercept = (call) =>
            call.path === path ? Response.json({ ...metadata, [endpoint]: value }) : undefined;
          expect((await failure(open().signIn())).code).toBe('refused');
          // Nor does the token of someone connected already go there.
          pass(11 * minutes);
          expect((await failure(open().records.get([ref(1)]))).code).toBe('refused');
          expect(page.left).toBeNull();
          expect(new Set(calls.map((call) => call.path))).toEqual(
            new Set(['/.well-known/hestia', path]),
          );
        }
      },
    );

    test('api', async () => {
      const path = '/.well-known/hestia';
      const discovery = await (await core.get(path)).json();
      await connect();
      const ask = async (api: string) => {
        calls = [];
        intercept = (call) =>
          call.path === path ? Response.json({ ...discovery, api }) : undefined;
        return failure(open().records.get([ref(1)]));
      };
      const elsewhere = wrong.filter(
        (value): value is string => typeof value === 'string' && value.includes(':'),
      );
      for (const api of ['//other.example/api', 'http://[', ...elsewhere]) {
        expect((await ask(api)).code).toBe('refused');
        expect(calls.filter((call) => call.path !== path)).toEqual([]);
      }
      // Paths, if odd ones: they must not become part of the host.
      for (const api of ['.other.example/api', '@other.example/api']) {
        await ask(api);
        expect(calls.filter((call) => call.path.startsWith('http'))).toEqual([]);
      }
    });
  });

  test('too much gives too_large, a wrong request refused, both with the reason', async () => {
    const hestia = await connect();
    const body = Buffer.alloc(limits.recordBytes + 1).toString('base64url');
    expect(await failure(hestia.records.write([item(1, { body })]))).toMatchObject({
      code: 'too_large',
      status: 413,
      message: 'A record is too large.',
    });
    expect(await failure(hestia.records.write([item(1, { base: 1 })]))).toMatchObject({
      code: 'refused',
      status: 400,
      message: 'A new revision must be higher than its base.',
    });
    const nameless = open({
      app: { name: ' ', domain: 'example.notes' },
      store: new MemoryStore(),
    });
    expect((await failure(nameless.signIn())).message).toContain('client_name');
  });

  test('what no server takes is not even sent', async () => {
    const hestia = await connect();
    const many = Array.from({ length: limits.batchItems + 1 }, (_, n) => n + 1);
    // Three records that are within the limit each, but not together.
    const body = Buffer.alloc(limits.recordBytes).toString('base64url');
    const large = [1, 2, 3].map((n) => item(n, { body }));
    expect(JSON.stringify({ items: large }).length).toBeGreaterThan(requestBytes);
    calls = [];
    for (const work of [
      () => hestia.records.write(large),
      () => hestia.records.write(many.map((n) => item(n))),
      () => hestia.records.get(many.map(ref)),
    ]) {
      const error = await failure(work);
      expect(error.code).toBe('too_large');
      expect(error.status).toBeUndefined();
    }
    expect(calls).toEqual([]);

    await hestia.records.write(many.slice(1).map((n) => item(n)));
    const { records } = await hestia.records.get(many.slice(1).map(ref));
    expect(records.map((record) => record?.id)).toEqual(many.slice(1).map(id));
  });

  test('a body of exactly the greatest size is sent, one byte more is not', async () => {
    const hestia = await connect();
    const sized = (bytes: number) => {
      const rest = JSON.stringify({ items: [item(1, { body: '' })] }).length;
      return [item(1, { body: 'A'.repeat(bytes - rest) })];
    };
    calls = [];
    // The server has the last word on it: a single record may not have that much.
    expect((await failure(hestia.records.write(sized(requestBytes)))).status).toBeDefined();
    expect(calls.at(-1)?.body.length).toBe(requestBytes);
    calls = [];
    expect((await failure(hestia.records.write(sized(requestBytes + 1)))).code).toBe('too_large');
    expect(calls).toEqual([]);
  });

  test('an answer that does not fit its request is refused', async () => {
    const hestia = await connect();
    const epoch = 'synthetic';
    const { base: _, ...record } = { ...item(1), seq: 1 };
    const ok = { status: 'ok', seq: 1 };
    const wrong: [path: string, answer: object, work: () => Promise<unknown>][] = [
      ['batch', { results: [] }, () => hestia.records.write([item(1)])],
      ['batch', { results: [ok, ok] }, () => hestia.records.write([item(1)])],
      ['get', { records: [] }, () => hestia.records.get([ref(1)])],
      ['get', { records: [record, null] }, () => hestia.records.get([ref(1)])],
      ['get', { records: [record] }, () => hestia.records.get([ref(2)])],
      ['get', { records: [{ ...record, collection: id(9) }] }, () => hestia.records.get([ref(1)])],
      // The right ones in the wrong order.
      ['get', { records: [null, record] }, () => hestia.records.get([ref(1), ref(2)])],
    ];
    for (const [name, answer, work] of wrong) {
      intercept = ({ path }) =>
        path.endsWith(`/${name}`) ? Response.json({ epoch, ...answer }) : undefined;
      expect(await failure(work())).toMatchObject({
        code: 'refused',
        message: 'The server gave an answer that makes no sense.',
      });
    }
  });

  test('tokens never appear in an error message', async () => {
    const hestia = await connect();
    const secrets = () =>
      JSON.stringify([...store.entries]).match(/[\w-]{43,}(?:\.[\w-]+)*/g) as string[];
    const seen: string[] = [];
    const collect = async () => {
      seen.push(...secrets());
      return failure(hestia.records.get([ref(1)]));
    };
    const errors: HestiaError[] = [];
    // The tokens sent back in every shape a broken server or proxy might choose.
    for (const status of [200, 400, 401, 403, 413, 500]) {
      for (const expired of [false, true]) {
        const echo = secrets().join(' ');
        if (expired) pass(11 * minutes);
        intercept = ({ body }) =>
          Response.json(
            {
              error: expired ? echo : { code: echo, message: `${echo} ${body}` },
              error_description: `${echo} ${body}`,
              access_token: echo,
            },
            { status, headers: { 'WWW-Authenticate': `Bearer error="${echo}"` } },
          );
        errors.push(await collect());
        intercept = () => undefined;
        await hestia.records.get([ref(1)]);
      }
    }
    endEveryGrant();
    errors.push(await collect());
    expect(new Set(seen).size).toBeGreaterThan(5);
    for (const error of errors) {
      const text = `${Bun.inspect(error)} ${error.message} ${error.stack} ${JSON.stringify(error)}`;
      for (const secret of seen) expect(text.includes(secret)).toBe(false);
      expect(error.cause).toBeUndefined();
    }
  });
});

describe('the registration', () => {
  test('is used again for the same app', async () => {
    const hestia = await connect();
    await hestia.signOut();
    pass(60 * minutes);
    await connect(open());
    expect(registrations()).toBe(1);
    page.url = new URL('https://notes.example/moved');
    await open().signIn();
    expect(registrations()).toBe(2);
    expect(page.left?.searchParams.get('redirect_uri')).toBe('https://notes.example/moved');
  });

  test('an expired registration is replaced by a new one', async () => {
    const hestia = open();
    await hestia.signIn();
    pass(9 * minutes);
    await hestia.signIn();
    expect(registrations()).toBe(1);
    // The server would still know it now, but perhaps no longer when the person has decided.
    pass(2 * minutes);
    await connect(hestia);
    expect(registrations()).toBe(2);
  });

  test('one the server has forgotten is replaced after one attempt in vain', async () => {
    const hestia = await connect();
    // Someone has begun anew with an empty database.
    core.stop();
    core = new TestServer();
    pass(11 * minutes);
    cookie = cookieFrom(await core.setUp());
    // No origin is approved there, so the browser hides even the refusal.
    expect((await failure(hestia.records.get([ref(1)]))).code).toBe('unreachable');
    await hestia.signOut();
    // Hestia's page says that it does not know this request, and to connect again from the app.
    await hestia.signIn();
    expect(registrations()).toBe(1);
    await connect(hestia);
    expect(registrations()).toBe(2);
  });
});

describe('the server address', () => {
  test('and the domain do not run into each other in the store', async () => {
    const keys: string[] = [];
    const watched: TokenStore = {
      get: async (key) => void keys.push(key),
      set: async () => {},
      delete: async () => {},
    };
    for (const [port, domain] of [
      ['8', '080.notes'],
      ['808', '0.notes'],
    ] as const) {
      const app = { name: 'Notes', domain };
      await open({ server: `http://localhost:${port}`, app, store: watched }).signedIn();
    }
    expect(new Set(keys).size).toBe(2);
  });

  test('may end in a slash', async () => {
    await connect(open({ server: `${server}/` }));
    // The same place in the store.
    expect(await open().signedIn()).toBe(true);
  });

  test('may be http only on this computer', async () => {
    for (const local of ['http://localhost:8080', 'http://127.0.0.1:8080/']) {
      expect(() => open({ server: local })).not.toThrow();
    }
    for (const wrong of [
      'http://hestia.example',
      'http://localhost.example',
      'hestia.example',
      'ftp://localhost',
      `${server}/path`,
      `${server}?a=1`,
      'https://user@hestia.example',
      '',
    ]) {
      expect((await failure(() => open({ server: wrong }))).code).toBe('refused');
    }
  });

  test('on http://localhost everything works as well', async () => {
    core.stop();
    core = new TestServer({ HESTIA_PUBLIC_URL: 'http://localhost:8080' });
    cookie = cookieFrom(await core.setUp());
    const local = ((url: string, init: RequestInit) =>
      browserFetch(url.replace('http://localhost:8080', server), init)) as typeof fetch;
    const hestia = await connect(open({ server: 'http://localhost:8080', fetch: local }));
    pass(11 * minutes);
    await hestia.records.write([item(1)]);
  });
});

// SPDX-License-Identifier: Apache-2.0

// Several devices of one person, with an app on each that works offline and syncs. The app here, Notebook, is also the
// example for whoever writes one: it is about the least that never loses or skips anything.
import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { limits, type OpenedRecord, type Write } from '../src/index.ts';
import { Device, passphrase } from './device.ts';

const collection = 'notes';

interface Note {
  /** Null once deleted. */
  text: string | null;
  /** The revision `text` builds on, 0 if the server has none. */
  rev: number;
  /** Not on the server yet. */
  changed: boolean;
}

class Notebook {
  /** What a real app keeps on the device, encrypted with `vault.seal`. */
  notes = new Map<string, Note>();
  sync = { epoch: '', cursor: 0 };
  device: Device;
  /** Two texts for one note: which one stays is the app's to say. */
  readonly keepMine: () => boolean;

  constructor(device: Device, keepMine = () => false) {
    this.device = device;
    this.keepMine = keepMine;
  }

  /** Works without the server. */
  edit(key: string, text: string | null) {
    this.notes.set(key, { text, rev: this.notes.get(key)?.rev ?? 0, changed: true });
  }

  async synchronise() {
    await this.pull();
    // More than once, since a text that is kept against another one has to be sent again.
    while (await this.push());
  }

  private async pull() {
    for (let more = true; more; ) {
      const page = await this.device.hestia.records.changes({ since: this.sync.cursor });
      if (page.epoch !== this.sync.epoch && this.sync.cursor > 0) {
        this.sync.cursor = 0;
        continue;
      }
      for (const record of page.records) this.take(record);
      // Only now: a page that was not dealt with comes again.
      this.sync = { epoch: page.epoch, cursor: page.next };
      more = page.more;
    }
  }

  private take(record: OpenedRecord) {
    if (record.state === 'unreadable') throw new Error('Nobody else writes here.');
    const mine = this.notes.get(record.key);
    // Its own writes come back as well. A changed note meets the conflict when it is sent.
    if (mine && (mine.changed || mine.rev >= record.rev)) return;
    const text = record.state === 'ok' ? (record.value as string) : null;
    this.notes.set(record.key, { text, rev: record.rev, changed: false });
  }

  /** Returns whether there is more to send. */
  private async push(): Promise<boolean> {
    const changed = [...this.notes].filter(([, note]) => note.changed).slice(0, limits.batchItems);
    if (changed.length === 0) return false;
    const items = changed.map(([key, { text, rev: base }]): Write => {
      const place = { collection, key, base };
      return text === null ? { ...place, deleted: true } : { ...place, value: text };
    });
    // They do not depend on each other, so one conflict need not stop the rest.
    const { results } = await this.device.hestia.records.write(items, { mode: 'each' });
    for (const [i, [key, note]] of changed.entries()) {
      const result = results[i];
      if (result?.status === 'ok')
        this.notes.set(key, { ...note, rev: result.rev, changed: false });
      if (result?.status !== 'conflict') continue;
      if (this.keepMine()) {
        this.notes.set(key, { ...note, rev: result.current?.rev ?? 0 });
      } else if (result.current) {
        this.notes.delete(key);
        this.take(result.current);
      }
    }
    return true;
  }

  texts() {
    const kept = [...this.notes].filter(([, note]) => note.text !== null);
    return Object.fromEntries(kept.map(([key, note]) => [key, note.text] as const).sort());
  }
}

let server: TestServer;
let cookie: string;
let first: Device;
beforeAll(async () => {
  server = new TestServer();
  setSystemTime(new Date(server.time));
  cookie = cookieFrom(await server.setUp());
  first = await Device.connect(server, cookie);
  await first.hestia.vault.create(passphrase);
});
afterAll(() => {
  setSystemTime();
  server.stop();
});

/** Another device of the same person, let in by the first. */
async function another(): Promise<Device> {
  const device = await Device.connect(server, cookie);
  const { code } = await first.hestia.vault.createDeviceCode({ passphrase });
  await device.hestia.vault.join(code, passphrase);
  return device;
}

test('what one device writes, another hears of and reads', async () => {
  const [a, b] = [new Notebook(first), new Notebook(await another())];
  let heard = () => {};
  const next = () =>
    new Promise<void>((resolve) => {
      heard = resolve;
    });
  const connected = next();
  const stop = b.device.hestia.onChange(() => heard());
  await connected;
  const changed = next();
  a.edit('heard', 'from a');
  await a.synchronise();
  await changed;
  await b.synchronise();
  expect(b.texts().heard).toBe('from a');
  stop();
});

test('two edit offline: the second meets the conflict, and both end alike', async () => {
  const a = new Notebook(first);
  const b = new Notebook(await another(), () => true);
  a.edit('both', 'one');
  await a.synchronise();
  await b.synchronise();
  a.edit('both', 'two, by a');
  b.edit('both', 'two, by b');
  await a.synchronise();
  await b.synchronise();
  await a.synchronise();
  expect([a.texts().both, b.texts().both]).toEqual(['two, by b', 'two, by b']);
});

test('a deletion arrives, also at a device that joins later', async () => {
  const [a, b] = [new Notebook(first), new Notebook(await another())];
  a.edit('gone', 'for a while');
  a.edit('stays', 'here');
  await a.synchronise();
  await b.synchronise();
  a.edit('gone', null);
  await a.synchronise();
  await b.synchronise();
  const c = new Notebook(await another());
  await c.synchronise();
  for (const { notes } of [a, b, c]) {
    expect(notes.get('gone')?.text).toBeNull();
    expect(notes.get('stays')?.text).toBe('here');
  }
  expect(c.texts()).toEqual(b.texts());
});

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('with lost requests, lost answers and restarts, all devices end alike', async () => {
  const runs = 200;
  let random = () => 0;
  const books = [first, await another(), await another()].map(
    (device) => new Notebook(device, () => random() < 0.5),
  );
  /** How likely a request about records gets lost on its way, and an answer on its way back. */
  let loss = 0;
  const lossy = (device: Device) => {
    const lost = (path: string) => path.includes('/records/') && random() < loss;
    device.intercept = ({ path }) => {
      if (lost(path)) throw new TypeError('Failed to fetch');
      return undefined;
    };
    device.answered = ({ path }) => {
      if (lost(path)) throw new TypeError('Failed to fetch');
    };
  };
  for (const { device } of books) lossy(device);
  const breaks = { lost: 0, restarts: 0 };

  for (let seed = 1; seed <= runs; seed++) {
    random = randomFrom(seed);
    loss = 0.2;
    for (let step = 0; step < 15; step++) {
      const book = books[Math.floor(random() * books.length)] as Notebook;
      const what = random();
      if (what < 0.6) {
        const key = `${seed}/${Math.floor(random() * 4)}`;
        book.edit(key, random() < 0.2 ? null : `${seed}.${step}`);
      } else if (what < 0.95) {
        await book.synchronise().catch((error) => {
          if (error.code !== 'unreachable') throw error;
          breaks.lost++;
        });
      } else {
        // The notes and the cursor are on the device; the page and all it had in memory are gone.
        book.device = book.device.reloaded(server);
        lossy(book.device);
        await book.device.hestia.vault.unlock({ passphrase });
        breaks.restarts++;
      }
    }
    loss = 0;
    // Twice, as what the last one sends is news for the others.
    for (const book of [...books, ...books]) await book.synchronise();
    const [a, b, c] = books.map((book) => book.texts());
    expect(b, `seed ${seed}`).toEqual(a ?? {});
    expect(c, `seed ${seed}`).toEqual(a ?? {});
  }
  // Whoever reads the whole feed at once sees the same, so no page has skipped anything.
  const late = new Notebook(await another());
  await late.synchronise();
  expect(late.texts()).toEqual(books[0]?.texts() ?? {});
  // Something did go wrong on the way, or this would show nothing.
  expect(breaks.lost).toBeGreaterThan(runs / 4);
  expect(breaks.restarts).toBeGreaterThan(runs / 10);
}, 60_000);

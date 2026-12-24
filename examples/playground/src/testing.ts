// SPDX-License-Identifier: Apache-2.0

import type {
  DeviceCode,
  Hestia,
  Home,
  OpenedRecord,
  Proof,
  Service,
  VaultState,
  Write,
  Written,
} from 'hestia-client';
// For tests only: one person's Hestia in memory, with as many devices as a test needs, in the form of the SDK. There
// is no encryption in it. The SDK is tested against the real server in its own package, and this app in e2e/.
import { HestiaError, type HestiaErrorCode, limits } from 'hestia-client';

interface Row {
  readonly collection: string;
  readonly key: string;
  readonly rev: number;
  readonly seq: number;
  /** Undefined for a deletion. */
  readonly value: unknown;
}

const fail = (code: HestiaErrorCode, message: string = code) => new HestiaError(code, message);

export class FakeServer {
  reachable = true;
  pageSize = 200;
  writes = 0;
  today = 20_000;
  /** Whether browsers here can unlock by passkey. */
  passkeys = false;
  readonly codes = new Map<string, { used: boolean }>();
  vault: { recoveryKey?: string } | null = null;
  #epoch = 1;
  #seq = 0;
  #oldest = 0;
  readonly #rows = new Map<string, Row>();
  readonly #spoiled = new Set<string>();
  readonly #blobs = new Map<string, { content: Blob; day: number }>();
  readonly #uploads = new Map<string, number>();
  readonly #listeners = new Set<() => void>();

  /** One that is connected and has its vault open, unless told otherwise. */
  async device(state: VaultState = 'unlocked'): Promise<FakeDevice> {
    if (state !== 'none') this.vault ??= {};
    return new FakeDevice(this, state);
  }

  /** As after a backup from before everything. */
  restore(): void {
    this.#epoch++;
    this.#seq = 0;
    this.#rows.clear();
  }

  /** As after 180 days. */
  forgetDeletions(): void {
    for (const [at, row] of this.#rows) if (row.value === undefined) this.#rows.delete(at);
    this.#oldest = this.#seq;
  }

  spoil(key: string): void {
    this.#spoiled.add(key);
  }

  listen(listener: () => void): () => void {
    this.#listeners.add(listener);
    queueMicrotask(listener);
    return () => void this.#listeners.delete(listener);
  }

  answer<T>(work: () => T): T {
    if (!this.reachable) throw fail('unreachable', 'The server cannot be reached.');
    return work();
  }

  write(items: readonly Write[], mode: 'all' | 'each') {
    if (items.length > limits.batchItems) throw fail('too_large');
    this.writes++;
    const fits = items.map(
      ({ collection, key, base }) => (this.#rows.get(`${collection}/${key}`)?.rev ?? 0) === base,
    );
    const stopped = mode === 'all' && fits.includes(false);
    const results = items.map((item, i): Written => {
      const at = `${item.collection}/${item.key}`;
      const row = this.#rows.get(at);
      if (!fits[i]) return { status: 'conflict', current: row ? this.#open(row) : null };
      if (stopped) return { status: 'not_written' };
      const { collection, key, base } = item;
      const value = 'value' in item ? structuredClone(item.value) : undefined;
      this.#rows.set(at, { collection, key, rev: base + 2, seq: ++this.#seq, value });
      // By two, so that nobody comes to rely on one: the real SDK makes leaps of its own.
      return { status: 'ok', rev: base + 2, seq: this.#seq };
    });
    if (!stopped) for (const listener of this.#listeners) queueMicrotask(listener);
    return { epoch: String(this.#epoch), results };
  }

  get(refs: readonly { collection: string; key: string }[]) {
    const rows = refs.map(({ collection, key }) => this.#rows.get(`${collection}/${key}`));
    return {
      epoch: String(this.#epoch),
      records: rows.map((row) => (row ? this.#open(row) : null)),
    };
  }

  changes(since: number) {
    const all = [...this.#rows.values()]
      .filter(({ seq }) => seq > since)
      .sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, this.pageSize);
    return {
      epoch: String(this.#epoch),
      records: page.map((row) => this.#open(row)),
      next: page.at(-1)?.seq ?? since,
      more: all.length > page.length,
      oldest: this.#oldest,
    };
  }

  /** In parts of four bytes, so that a test can break it off. */
  async upload(
    key: string,
    content: Blob,
    { onProgress, signal }: { onProgress?: (sent: number) => void; signal?: AbortSignal } = {},
  ) {
    const id = `blob-${key}`;
    for (let sent = this.#uploads.get(id) ?? 0; sent < content.size; ) {
      signal?.throwIfAborted();
      sent = Math.min(sent + 4, content.size);
      this.#uploads.set(id, sent);
      onProgress?.(sent);
      await Promise.resolve();
    }
    this.#uploads.delete(id);
    this.#blobs.set(id, { content, day: this.today });
    return { id, size: content.size + 28 };
  }

  download(id: string, range?: { start: number; end: number }) {
    const blob = this.#blobs.get(id);
    if (!blob) return null;
    return range ? blob.content.slice(range.start, range.end) : blob.content;
  }

  blobs() {
    const blobs = [...this.#blobs].map(([id, { content, day }]) => ({
      id,
      size: content.size,
      day,
    }));
    return { epoch: String(this.#epoch), blobs, more: false };
  }

  stored(): number {
    const files = [...this.#blobs.values()].map(({ content }) => content.size);
    return files.reduce((sum, size) => sum + size, this.#rows.size * 512);
  }

  deleteBlob(id: string) {
    this.#blobs.delete(id);
  }

  #open({ collection, key, rev, seq, value }: Row): OpenedRecord {
    const id = `${collection}/${key}`;
    if (this.#spoiled.has(key)) return { id, rev, seq, state: 'unreadable', collection };
    if (value === undefined) return { id, rev, seq, state: 'deleted', collection, key };
    return { id, rev, seq, state: 'ok', collection, key, value: structuredClone(value) };
  }
}

const answering = (async (input: RequestInfo | URL) =>
  new Response(`hello from ${new Request(input).url}`)) as typeof fetch;

export class FakeDevice implements Hestia {
  readonly #server: FakeServer;
  #state: VaultState;
  passphrase = 'synthetic passphrase';
  passkey = false;
  connected = true;
  /** Another device has removed this one. */
  keyChanged = false;
  /** Somebody else is signed in, or the server is a new one. */
  otherData = false;

  constructor(server: FakeServer, state: VaultState) {
    this.#server = server;
    this.#state = state;
  }

  readonly signIn = async () => {};
  readonly completeSignIn = async () => 'nothing-to-do' as const;
  readonly signedIn = async () => this.connected;
  readonly space = async () => ((await this.signedIn()) ? 'synthetic' : undefined);
  readonly signOut = async () => {
    this.connected = false;
  };
  readonly onChange = (listener: () => void) => this.#server.listen(listener);

  readonly records: Hestia['records'] = {
    write: async (items, { mode = 'all' } = {}) =>
      this.#open(() => this.#server.write(items, mode)),
    get: async (refs) => this.#open(() => this.#server.get(refs)),
    changes: (async ({ since, bodies }: { since: number; bodies?: boolean }) =>
      this.#open(() => {
        const page = this.#server.changes(since);
        if (bodies !== false) return page;
        const heads = page.records.map(({ id, rev, seq, state }) => ({
          id,
          rev,
          seq,
          collection: id.slice(0, id.indexOf('/')),
          deleted: state === 'deleted',
        }));
        return { ...page, records: heads };
      })) as Hestia['records']['changes'],
    idOf: async (collection, key) => `${collection}/${key}`,
  };
  /** Set by a test that has a home. */
  homes: readonly Home[] = [];
  /** What the person has allowed, as `<route> <origin>`. */
  readonly allowed = new Set<string>();
  /** Who made the calls to the internet, in order. */
  readonly calledBy: string[] = [];
  /** How an address on the internet answers. */
  answering: typeof fetch = answering;
  readonly link: Hestia['link'] = {
    add: async (code) => {
      const [home] = this.homes;
      if (!home || code !== 'hestia-link:synthetic') throw fail('bad_code');
      this.homes = [{ ...home, linked: true }];
      return { ...home, linked: true };
    },
    homes: async () => this.#open(() => [...this.homes]),
    remove: async (id) => {
      this.homes = this.homes.map((home) => (home.id === id ? { ...home, linked: false } : home));
    },
  };
  readonly services = async (): Promise<Service[]> =>
    this.homes
      .filter(({ linked }) => linked)
      .map((home) => ({
        id: 's',
        name: 'Ollama',
        classes: ['llm::ollama'],
        home,
        url: 'https://s.home.invalid',
        fetch: answering,
        WebSocket,
      }));
  readonly proxy: Hestia['proxy'] = {
    routes: async () => [
      ...this.homes
        .filter(({ linked }) => linked)
        .map(({ id, name, online }) => ({ id, name, online, readsTraffic: false })),
      { id: 'hestia', name: 'Hestia', online: true, readsTraffic: true },
    ],
    via: (id) => ({
      ask: async (origin) => (this.allowed.has(`${id} ${origin}`) ? 'approved' : 'waiting'),
      fetch: ((...asked: Parameters<typeof fetch>) => {
        this.calledBy.push(id);
        return this.answering(...asked);
      }) as typeof fetch,
    }),
  };
  /** What the person may still add, null without a limit. */
  left: number | null = null;
  readonly usage = async () =>
    this.#open(() => ({ bytes: this.#server.stored(), left: this.left }));
  readonly blobs: Hestia['blobs'] = {
    upload: async (key, content, options) =>
      this.#open(() => this.#server.upload(key, content, options)),
    download: async (id, range) => this.#open(() => this.#server.download(id, range)),
    list: async () => this.#open(() => this.#server.blobs()),
    delete: async (id) => this.#open(() => this.#server.deleteBlob(id)),
  };

  readonly vault: Hestia['vault'] = {
    state: async () => this.#state,
    create: async (passphrase) => {
      if (this.#server.vault) throw fail('vault_exists');
      this.#server.vault = {};
      this.#enter(passphrase);
    },
    unlock: async (proof) => {
      this.#check(proof);
      this.#state = 'unlocked';
    },
    lock: () => {
      this.#state = 'locked';
    },
    changePassphrase: async (proof, passphrase) => {
      this.#check(proof);
      this.#enter(passphrase);
    },
    passkeysWork: async () => this.#server.passkeys,
    hasPasskey: async () => this.passkey,
    addPasskey: async (proof) => {
      this.#check(proof);
      this.passkey = true;
    },
    removePasskey: async () => {
      this.passkey = false;
    },
    createRecoveryKey: async (proof) => {
      this.#check(proof);
      const recoveryKey = `RECOVERY-${crypto.randomUUID()}`;
      this.#server.vault = { recoveryKey };
      return recoveryKey;
    },
    restore: async (recoveryKey, passphrase) => {
      if (this.#server.vault?.recoveryKey !== recoveryKey) throw fail('bad_code');
      this.#enter(passphrase);
    },
    createDeviceCode: async (proof): Promise<DeviceCode> => {
      this.#check(proof);
      const code = `CODE-${crypto.randomUUID()}`;
      const entry = { used: false };
      this.#server.codes.set(code, entry);
      return {
        code,
        expiresAt: Date.now() / 1000 + 600,
        used: async () => entry.used,
        cancel: async () => void this.#server.codes.delete(code),
      };
    },
    join: async (code, passphrase) => {
      const entry = this.#server.codes.get(code);
      if (!entry || entry.used) throw fail('bad_code');
      this.#enter(passphrase);
      entry.used = true;
    },
    removeOtherDevices: async (proof) => this.#check(proof),
    moveHere: async (proof) => {
      this.#check(proof);
      this.otherData = false;
    },
    forget: async () => {
      this.#state = 'none';
    },
    // Turned around, so that a test can tell whether something was sealed.
    seal: async (name, value) =>
      this.#open(() => new TextEncoder().encode(JSON.stringify([name, value])).reverse()),
    open: async (name, sealed) =>
      this.#open(() => {
        const [as, value] = JSON.parse(new TextDecoder().decode(sealed.slice().reverse()));
        if (as !== name) throw fail('unreadable');
        return value;
      }),
  };

  #enter(passphrase: string): void {
    if (passphrase.length < 12) throw fail('weak_passphrase');
    this.passphrase = passphrase;
    this.#state = 'unlocked';
  }

  #check(proof: Proof): void {
    if ('passkey' in proof ? !this.passkey : proof.passphrase !== this.passphrase) {
      throw fail('passkey' in proof ? 'passkey_failed' : 'wrong_passphrase');
    }
  }

  #open<T>(work: () => T): T {
    if (!this.connected) throw fail('signed_out');
    if (this.#state !== 'unlocked') throw fail('locked');
    if (this.keyChanged) throw fail('key_changed');
    if (this.otherData) throw fail('other_vault');
    return this.#server.answer(work);
  }
}

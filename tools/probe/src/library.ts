// SPDX-License-Identifier: AGPL-3.0-only

// Devices of a person whose app uses hestia-client, as chatsuki or any other app does. The rest of this tool speaks the
// protocol directly; here the library encrypts, and what reaches the server is looked at on its way.
import { createHestia, type Hestia, HestiaError, type TokenStore } from 'hestia-client';
import type { Account } from './account.ts';
import { type App, origin } from './app.ts';
import type { Connection } from './connection.ts';
import { Shelf } from './records.ts';

/** For made-up data. A real one is chosen by the person. */
export const passphrase = 'synthetic passphrase of the probe';
export const collection = 'notes';

/** What a browser gives to a page, as far as signing in needs it: an address bar and its history. */
class Page {
  #url = new URL(`${origin}/`);
  /** Where the app sends the person. */
  target = '';
  readonly state = null;

  goTo(url: URL): void {
    this.#url = url;
  }
  get href() {
    return this.#url.href;
  }
  get origin() {
    return this.#url.origin;
  }
  get pathname() {
    return this.#url.pathname;
  }
  get search() {
    return this.#url.search;
  }
  get hash() {
    return this.#url.hash;
  }
  assign(url: string): void {
    this.target = url;
  }
  replaceState(_state: unknown, _title: string, url: string): void {
    this.#url = new URL(url, this.#url);
  }
}

function memoryStore(): TokenStore {
  const entries = new Map<string, unknown>();
  return {
    get: async (key) => structuredClone(entries.get(key)),
    set: async (key, value) => void entries.set(key, structuredClone(value)),
    delete: async (key) => void entries.delete(key),
  };
}

export interface Device {
  readonly hestia: Hestia;
  /** Everything this device has sent to the API, addresses included, while `recording` was on. */
  readonly sent: Buffer[];
  recording: boolean;
}

/** All devices of one run, on one vault. */
export class Library {
  readonly #connection: Connection;
  readonly #account: Account;
  readonly #say: (text: string) => void;
  readonly #notes: Shelf;
  readonly #devices: Device[] = [];
  #first: Promise<Device> | undefined;
  #domain = '';
  #generation = 0;

  constructor(
    connection: Connection,
    account: Account,
    app: App,
    say: (text: string) => void = () => {},
  ) {
    this.#connection = connection;
    this.#account = account;
    this.#say = say;
    this.#notes = new Shelf(app, 'library');
  }

  /**
   * A device that is signed in, with the vault open. A person has one vault for good, so later runs come back to it with
   * its recovery key, which this tool may keep on the server, among its own records: it guards nothing but made-up data.
   */
  first(): Promise<Device> {
    this.#first ??= this.#enter();
    return this.#first;
  }

  async #enter(): Promise<Device> {
    await this.#notes.open(1);
    const [note] = await this.#notes.get([0]);
    const [generation, recoveryKey] = note
      ? Buffer.from(note.body, 'base64url').toString().split(' ')
      : [];
    this.#generation = Number(generation ?? 0);
    const device = await this.device();
    if (recoveryKey) {
      try {
        await device.hestia.vault.restore(recoveryKey, passphrase);
        return device;
      } catch (error) {
        if (!(error instanceof HestiaError) || error.code !== 'bad_code') throw error;
      }
    } else {
      try {
        await device.hestia.vault.create(passphrase);
        await this.keepRecoveryKey(device);
        return device;
      } catch (error) {
        if (!(error instanceof HestiaError) || error.code !== 'vault_exists') throw error;
      }
    }
    // A run was stopped before it could keep the key, so nobody can open that vault again. As for a person who has lost
    // everything, only a new beginning is left.
    this.#say('The vault of an earlier run cannot be opened any more: starting a new one.');
    await device.hestia.signOut();
    this.#generation++;
    const fresh = await this.device();
    await fresh.hestia.vault.create(passphrase);
    await this.keepRecoveryKey(fresh);
    return fresh;
  }

  async keepRecoveryKey({ hestia }: Device): Promise<string> {
    const recoveryKey = await hestia.vault.createRecoveryKey({ passphrase });
    const body = Buffer.from(`${this.#generation} ${recoveryKey}`).toString('base64url');
    await this.#notes.write([0], { body });
    return recoveryKey;
  }

  /** Another device: signed in, without a vault yet. */
  async device(): Promise<Device> {
    // Apart from the tool's main app: signing out other devices would end the access that `login` keeps.
    this.#domain = `hestia.probe.library${this.#generation || ''}`;
    const device: Device = {
      sent: [],
      recording: false,
      hestia: createHestia({
        server: this.#connection.origin,
        app: { name: 'Hestia probe', domain: this.#domain },
        scopes: ['records', 'blobs'],
        collections: [collection],
        store: memoryStore(),
        fetch: (async (url: string, init: RequestInit) => {
          if (device.recording) device.sent.push(Buffer.from(url), await bytesOf(init.body));
          // A browser would add it.
          const headers = { ...(init.headers as Record<string, string>), Origin: origin };
          return fetch(url, { ...init, headers });
        }) as typeof fetch,
      }),
    };
    await this.#signIn(device.hestia);
    this.#devices.push(device);
    return device;
  }

  async #signIn(hestia: Hestia): Promise<void> {
    const page = new Page();
    // The library reads the address bar itself. One device at a time signs in, so they can share it.
    Object.assign(globalThis, { location: page, history: page });
    try {
      await hestia.signIn();
    } catch (error) {
      if (!(error instanceof HestiaError) || error.status !== 429) throw error;
      this.#say('The server limits attempts: waiting 60 seconds.');
      await Bun.sleep(60_000);
      await hestia.signIn();
    }
    page.goTo(await this.#account.approve(page.target));
    const result = await hestia.completeSignIn();
    if (result !== 'signed-in') throw new Error(`signing in ended with "${result}"`);
  }

  /** Ends the access of all devices. The vault and its data stay for the next run. */
  async leave(): Promise<void> {
    for (const { hestia } of this.#devices) await hestia.signOut();
  }
}

const bytesOf = async (body: RequestInit['body']) =>
  Buffer.from(await new Response(body ?? null).arrayBuffer());

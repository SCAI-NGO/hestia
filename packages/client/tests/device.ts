// SPDX-License-Identifier: Apache-2.0

// For tests: a device that is already connected to the real server. How it gets there is client.test.ts's business.
// hestia-core (AGPL) is for the tests only; this folder is never shipped.
import { TestApp } from 'hestia-core/src/oauth/testing.ts';
import { origin, type TestServer } from 'hestia-core/src/testing.ts';
import type { Scope, WriteItem } from 'hestia-protocol';
import { stretching } from '../../vault/src/passphrase.ts';
import { connectionOf } from '../src/client.ts';
import { createHestia, type Hestia, type TokenStore } from '../src/index.ts';
import { pageLocks } from '../src/store.ts';

export const appOrigin = 'https://notes.example';
const domain = 'example.notes';
export const passphrase = 'synthetic correct horse';

// Dozens of passphrases are typed in these tests. What the real ones cost is hestia-vault's business.
Object.assign(stretching, { memory: 256, passes: 2 });

let linkWorker: (() => Worker) | undefined;
/** For all devices from now on: where the encryption of the home link runs. */
export function throughWorker(worker: typeof linkWorker): void {
  linkWorker = worker;
}

export class MemoryStore implements TokenStore {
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

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly init: RequestInit;
}

export class Device {
  readonly store = new MemoryStore();
  readonly calls: Call[] = [];
  /** Stands in for the server when it returns an answer or throws. */
  intercept: (call: Call) => Response | undefined | Promise<Response | undefined> = () => undefined;
  /** Sees every answer before the app does; what it throws is a connection that broke. */
  answered: (call: Call, response: Response) => void = () => {};
  readonly hestia: Hestia;
  /** The same access without the vault, to see what the server has. */
  readonly raw: ReturnType<typeof connectionOf>;

  readonly #address: string;

  private constructor(server: TestServer, address = origin, scopes = 'records blobs') {
    this.#address = address;
    const options = {
      server: address,
      app: { name: 'Notes', domain },
      scopes: scopes.split(' ') as Scope[],
      store: this.store,
      locks: pageLocks(),
      fetch: (async (url: string, init: RequestInit) => {
        const { pathname, search } = new URL(url);
        const call = { method: init.method ?? 'GET', path: pathname, init };
        this.calls.push(call);
        const instead = await this.intercept(call);
        if (instead) return instead;
        const headers = new Headers(init.headers);
        headers.set('Origin', appOrigin);
        const response = await server.request(pathname + search, { ...init, headers });
        if (!response.headers.has('Access-Control-Allow-Origin')) {
          throw new TypeError('Failed to fetch');
        }
        this.answered(call, response);
        return response;
      }) as typeof fetch,
    };
    this.hestia = createHestia({
      ...options,
      collections: ['notes', 'drafts'],
      ...(linkWorker && { linkWorker }),
    });
    this.raw = connectionOf(options);
  }

  /** `address` where the server has one of its own, such as a port on this computer. */
  static async connect(
    server: TestServer,
    cookie: string,
    address = origin,
    scopes = 'records blobs',
  ): Promise<Device> {
    const app = await TestApp.register(server, appOrigin, domain, scopes);
    const tokens = await app.connect(cookie);
    const device = new Device(server, address, scopes);
    device.store.entries.set(`tokens:${address}/${domain}`, {
      clientId: app.clientId,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      session: crypto.randomUUID(),
      space: tokens.space,
    });
    return device;
  }

  /** The same device after a reload of the page: the store is what remains. */
  reloaded(server: TestServer): Device {
    const device = new Device(server, this.#address);
    for (const [key, value] of this.store.entries) device.store.entries.set(key, value);
    return device;
  }

  count(path: string): number {
    return this.calls.filter((call) => call.path === path).length;
  }
}

export const id = (n: number) => Buffer.alloc(16, n).toString('base64url');
export const item = (n: number, changes: Partial<WriteItem> = {}): WriteItem => ({
  collection: id(1),
  id: id(n),
  base: 0,
  rev: 1,
  deleted: false,
  envelope: 1,
  body: Buffer.from(`body ${n}`).toString('base64url'),
  ...changes,
});
export const ref = (n: number) => ({ collection: id(1), id: id(n) });

// SPDX-License-Identifier: Apache-2.0

// For tests: a backend for several devices, a device's store, and an authenticator.
import type { Backend, KeyStore, Passkeys } from '../src/index.ts';
import { VaultError } from '../src/index.ts';

type Bytes = Uint8Array<ArrayBuffer>;

export class MemoryStore implements KeyStore {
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

export class MemoryBackend implements Backend {
  readonly address = 'https://backend.example';
  readonly envelopes = new Map<string, { rev: number; body: Bytes; endsAt: number }>();
  stored = false;
  othersEnded = 0;
  /** Changes when a device signs in anew. */
  signedIn = 'first';
  /** Another text for another person. */
  whose = 'mine';
  /** Throws instead of answering, before or after the work is done. */
  fails: { on: string; when: 'before' | 'after' } | undefined;
  #rev = 0;

  async #answer<T>(name: string, work: () => T): Promise<T> {
    const { on, when } = this.fails ?? {};
    if (on === name && when === 'before') throw new Error('unreachable');
    const result = work();
    if (on === name) throw new Error('unreachable');
    return result;
  }
  get(label: string) {
    return this.#answer('get', () => {
      const found = this.envelopes.get(label);
      return found && found.endsAt > Date.now() ? found : null;
    });
  }
  put(label: string, base: number, body: Bytes, expiresIn = Number.POSITIVE_INFINITY) {
    return this.#answer('put', () => {
      if ((this.envelopes.get(label)?.rev ?? 0) !== base) return false;
      this.envelopes.set(label, { rev: ++this.#rev, body, endsAt: Date.now() + expiresIn * 1000 });
      return true;
    });
  }
  delete(label: string) {
    return this.#answer('delete', () => void this.envelopes.delete(label));
  }
  labels() {
    return this.#answer('labels', () => [...this.envelopes.keys()]);
  }
  hasData() {
    return this.#answer('hasData', () => this.stored);
  }
  async session() {
    return this.signedIn;
  }
  async space() {
    return this.whose;
  }
  endOthers() {
    return this.#answer('endOthers', () => void this.othersEnded++);
  }
}

export class Authenticator implements Passkeys {
  /** By the ID's first byte. */
  readonly #seeds = new Map<number, Bytes>();
  #next = 1;
  async work() {
    return true;
  }
  async create(_app: string, _person: string, salt: Bytes) {
    const id = Uint8Array.of(this.#next++, 7, 7);
    this.#seeds.set(id[0] ?? 0, crypto.getRandomValues(new Uint8Array(32)));
    return { id, secret: await this.secret(id, salt) };
  }
  async secret(id: Bytes, salt: Bytes) {
    const seed = this.#seeds.get(id[0] ?? 0);
    if (!seed) throw new VaultError('passkey_failed', 'Not known here.');
    const all = Uint8Array.from([...seed, ...salt]);
    return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  }
}

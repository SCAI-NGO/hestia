// SPDX-License-Identifier: Apache-2.0

// For tests only: a server's records in memory, held to the rule that `base` must be the current revision, and what
// the browser keeps. hestia-client is tested against the real server in its own package.
import { type Hestia, HestiaError, type StoredRecord, type WriteItem } from 'hestia-client';
import type { Keeper, Kept } from './keeper.ts';

const unused = () => {
  throw new Error('This app does not use it.');
};

export class FakeHestia implements Hestia {
  /** The one record there is. Whoever asks for another ID gets nothing. */
  stored: StoredRecord | null = null;
  connected = true;
  reachable = true;
  /** The next write arrives, but its answer does not. */
  loseAnswer = false;
  /** The next write does not even arrive. */
  loseWrite = false;
  readonly written: WriteItem[] = [];
  left = 0;
  completed: Awaited<ReturnType<Hestia['completeSignIn']>> | HestiaError = 'nothing-to-do';

  readonly signIn = async () => {
    this.#answer();
    this.left++;
  };
  readonly completeSignIn = async () => {
    if (this.completed instanceof HestiaError) throw this.completed;
    return this.completed;
  };
  readonly signedIn = async () => this.connected;
  readonly signOut = async () => {
    this.connected = false;
  };
  readonly onChange = unused;
  readonly envelopes = { list: unused, get: unused, put: unused, delete: unused };
  readonly records: Hestia['records'] = {
    changes: unused,
    get: async (refs) => {
      this.#answer(true);
      return { epoch: 'synthetic', records: refs.map((ref) => this.#find(ref)) };
    },
    write: async ([item]) => {
      this.#answer(true);
      if (!item) throw new Error('Nothing to write.');
      this.written.push(item);
      if (this.loseWrite) {
        this.loseWrite = false;
        throw new HestiaError('unreachable', 'The server cannot be reached.');
      }
      const current = this.#find(item);
      if (item.base !== (current?.rev ?? 0)) {
        return { epoch: 'synthetic', results: [{ status: 'conflict', current }] };
      }
      const { base: _, ...record } = item;
      this.stored = { ...record, seq: this.written.length };
      if (this.loseAnswer) {
        this.loseAnswer = false;
        throw new HestiaError('unreachable', 'The server cannot be reached.');
      }
      return { epoch: 'synthetic', results: [{ status: 'ok', seq: this.stored.seq }] };
    },
  };

  /** Leaves the record in place with a body nobody can open. */
  spoil(): void {
    if (!this.stored) throw new Error('Nothing is stored.');
    this.stored = { ...this.stored, body: 'A'.repeat(1400) };
  }

  #find({ collection, id }: { collection: string; id: string }): StoredRecord | null {
    const { stored } = this;
    return stored?.collection === collection && stored.id === id ? stored : null;
  }

  #answer(needsAccess = false) {
    if (!this.reachable) throw new HestiaError('unreachable', 'The server cannot be reached.');
    if (needsAccess && !this.connected) throw new HestiaError('signed_out', 'Not connected.');
  }
}

export class MemoryKeeper implements Keeper {
  readonly entries: Partial<Kept> = {};
  async get<K extends keyof Kept>(key: K): Promise<Kept[K] | undefined> {
    return this.entries[key];
  }
  async update<K extends keyof Kept>(key: K, change: (old: Kept[K] | undefined) => Kept[K]) {
    const value = change(this.entries[key]);
    this.entries[key] = value;
    return value;
  }
}

// SPDX-License-Identifier: Apache-2.0

// For tests only: a server's record in memory, held to the rule that `base` must be the current revision, a vault that
// encrypts nothing, and what the browser keeps. hestia-client is tested against the real server in its own package.
import { type Hestia, HestiaError, type OpenedRecord, type VaultState } from 'hestia-client';
import type { Keeper, Kept } from './keeper.ts';

const unused = () => {
  throw new Error('This app does not use it.');
};

export const passphrase = 'synthetic correct horse';
export const deviceCode = 'hestia-device:1:synthetic:https://hestia.example';

export class FakeHestia implements Hestia {
  /** The one record there is. */
  stored: OpenedRecord | null = null;
  connected = true;
  reachable = true;
  /** The next write arrives, but its answer does not. */
  loseAnswer = false;
  readonly written: { base: number; rev: number }[] = [];
  left = 0;
  completed: Awaited<ReturnType<Hestia['completeSignIn']>> | HestiaError = 'nothing-to-do';

  vaultState: VaultState = 'locked';
  passkey = false;
  /** Another device has changed the key. */
  keyChanged = false;
  /** Somebody else is signed in, or the server is a new one. */
  otherData = false;
  /** The backend has a vault already. */
  vaultExists = false;
  readonly done: string[] = [];

  readonly signIn = async () => {
    this.#answer();
    this.left++;
  };
  readonly completeSignIn = async () => {
    if (this.completed instanceof HestiaError) throw this.completed;
    return this.completed;
  };
  readonly signedIn = async () => this.connected;
  readonly space = async () => (this.connected ? 'synthetic' : undefined);
  readonly signOut = async () => {
    this.connected = false;
  };
  readonly onChange = unused;
  readonly blobs = { upload: unused, download: unused, list: unused, delete: unused };
  readonly link = { add: unused, homes: unused, remove: unused };
  readonly services = unused;
  readonly usage = unused;
  readonly proxy = { routes: unused, use: unused, ask: unused, fetch: unused };

  readonly vault: Hestia['vault'] = {
    state: async () => this.vaultState,
    create: async () => {
      if (this.vaultExists) throw new HestiaError('vault_exists', 'There is a vault already.');
      this.vaultState = 'unlocked';
    },
    unlock: async (proof) => {
      this.#prove(proof);
      this.vaultState = 'unlocked';
    },
    lock: () => {
      if (this.vaultState === 'unlocked') this.vaultState = 'locked';
    },
    join: async (code) => this.#join(code === deviceCode),
    restore: async (key) => this.#join(key === 'SYNTHETIC-KEY'),
    passkeysWork: async () => true,
    hasPasskey: async () => this.passkey,
    addPasskey: async (proof) => {
      this.#prove(proof);
      this.passkey = true;
    },
    createRecoveryKey: async (proof) => {
      this.#prove(proof);
      this.done.push('recovery key');
      return 'SYNTHETIC-KEY';
    },
    createDeviceCode: async (proof) => {
      this.#prove(proof);
      return { code: deviceCode, expiresAt: 0, used: async () => false, cancel: async () => {} };
    },
    removeOtherDevices: async (proof) => {
      this.#prove(proof);
      this.done.push('others removed');
    },
    changePassphrase: unused,
    moveHere: async (proof) => {
      this.#prove(proof);
      this.otherData = false;
    },
    removePasskey: unused,
    forget: unused,
    seal: async (name, value) => {
      this.#open();
      return new Uint8Array(new TextEncoder().encode(JSON.stringify([name, value])).map(flip));
    },
    open: async (name, sealed) => {
      this.#open();
      const [kept, value] = JSON.parse(new TextDecoder().decode(sealed.map(flip)));
      if (kept !== name) throw new HestiaError('unreadable', 'Not this.');
      return value;
    },
  };

  readonly records: Hestia['records'] = {
    changes: unused,
    idOf: unused,
    get: async () => {
      this.#open();
      this.#belong();
      this.#answer(true);
      return { epoch: 'synthetic', records: [this.stored] };
    },
    write: async ([item]) => {
      this.#open();
      this.#belong();
      if (!item || 'deleted' in item) throw new Error('Nothing to write.');
      if (JSON.stringify(item.value).length > 1_048_576) {
        throw new HestiaError('too_large', 'A record can hold at most 1 MiB.');
      }
      this.#answer(true);
      const { collection, key, base, seen = 0, value } = item;
      const current = this.stored;
      if (base !== (current?.rev ?? 0)) {
        const own =
          current?.state === 'ok' &&
          current.rev > base &&
          JSON.stringify(current.value) === JSON.stringify(value);
        if (own) return ok(current);
        return { epoch: 'synthetic', results: [{ status: 'conflict', current }] };
      }
      const rev = Math.max(base, seen) + 1;
      this.written.push({ base, rev });
      const seq = this.written.length;
      this.stored = { id: 'synthetic', rev, seq, state: 'ok', collection, key, value };
      if (this.loseAnswer) {
        this.loseAnswer = false;
        throw new HestiaError('unreachable', 'The server cannot be reached.');
      }
      return ok(this.stored);
    },
  };

  /** Leaves the record in place, but nobody can open it. */
  spoil(rev = this.stored?.rev ?? 1): void {
    this.stored = { id: 'synthetic', rev, seq: 1, state: 'unreadable', collection: 'notes' };
  }

  #prove(proof: { passphrase: string } | { passkey: true }) {
    if ('passkey' in proof ? !this.passkey : proof.passphrase !== passphrase) {
      throw new HestiaError('wrong_passphrase', 'This is not the passphrase.');
    }
  }
  #join(right: boolean) {
    if (!right) throw new HestiaError('bad_code', 'This code is wrong.');
    this.keyChanged = false;
    this.vaultState = 'unlocked';
  }
  #open() {
    if (this.vaultState !== 'unlocked') throw new HestiaError('locked', 'Unlock it first.');
    if (this.keyChanged) throw new HestiaError('key_changed', 'Join again.');
  }
  #belong() {
    if (this.otherData) throw new HestiaError('other_vault', 'The key here is for other data.');
  }
  #answer(needsAccess = false) {
    if (!this.reachable) throw new HestiaError('unreachable', 'The server cannot be reached.');
    if (needsAccess && !this.connected) throw new HestiaError('signed_out', 'Not connected.');
  }
}

const flip = (byte: number) => byte ^ 0xff;
const ok = ({ rev, seq }: OpenedRecord) => ({
  epoch: 'synthetic',
  results: [{ status: 'ok' as const, rev, seq }],
});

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

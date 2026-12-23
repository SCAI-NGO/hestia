// SPDX-License-Identifier: Apache-2.0
import { type Bytes, fromBase64url, random, toBase64url, toHex, uint32, utf8 } from './bytes.ts';
import { readDeviceCode, readRecoveryKey, writeDeviceCode, writeRecoveryKey } from './codes.ts';
import { VaultError } from './errors.ts';
import { Format } from './format.ts';
import { browserPasskeys, type Passkeys } from './passkey.ts';
import { checkStrength, type Stretch, stretch, stretching } from './passphrase.ts';
import {
  keysIn,
  newKey,
  type Purpose,
  unwrapKeys,
  unwrapOne,
  wrapKeys,
  wrapOne,
  wrappingKey,
} from './wrapping.ts';

/** Where the locked vault lies on this device. Values are plain objects of text and numbers. */
export interface KeyStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** What a vault needs of the place where the app keeps its data. It sees no key: what it gets is wrapped. */
export interface Backend {
  /** Its address, as a new device would need it. No spaces. */
  readonly address: string;
  /** Small packages, by label. */
  get(label: string): Promise<{ rev: number; body: Bytes } | null>;
  /** Writes one if `base` is still its revision, 0 for a new one; false if it is not. Seconds until it ends. */
  put(label: string, base: number, body: Bytes, expiresIn?: number): Promise<boolean>;
  delete(label: string): Promise<void>;
  labels(): Promise<string[]>;
  /** Whether the app has stored anything there. */
  hasData(): Promise<boolean>;
  /** Another text each time this device was let in anew. Asks nobody. */
  session(): Promise<string>;
  /** Names whose data it is: the same on all devices of a person, another text for anybody else. */
  space(): Promise<string>;
  /** Ends the access of every other device. */
  endOthers(): Promise<void>;
}

/** Shows that the person at the device may open the vault. */
export type Proof = { readonly passphrase: string } | { readonly passkey: true };

export type VaultState = 'none' | 'locked' | 'unlocked';

export interface DeviceCode {
  /** For a QR code, or to be typed. Whoever has it within the ten minutes has the vault. */
  readonly code: string;
  /** In seconds since 1970, by this device's clock. */
  readonly expiresAt: number;
  /** Whether a device has joined with it. False as well once it has ended unused. */
  used(): Promise<boolean>;
  cancel(): Promise<void>;
}

/** What a device keeps. Nothing in it is of use without the passphrase or the passkey. */
interface Kept {
  readonly format: 'hestia-key-v1';
  /** The vault's keys, wrapped by the lock key. */
  readonly keys: string;
  /** The lock key, wrapped by the passphrase. */
  readonly passphrase: { salt: string; memory: number; passes: number; wrapped: string };
  /** The lock key once more, wrapped by the secret of a passkey. */
  readonly passkey?: { id: string; salt: string; wrapped: string };
  /** When the passphrase was typed last, in milliseconds. */
  readonly typedAt: number;
  /** Whose data the keys are for, as the backend names it. Missing in vaults from before it was kept. */
  readonly space?: string;
}

export interface KeyringOptions {
  /** Names the app's data, such as `example.notes`. One vault per name and store. */
  readonly name: string;
  /** What the browser calls the app when it asks for a passkey. */
  readonly appName: string;
  readonly store: KeyStore;
  readonly backend: Backend;
  readonly locks: Pick<LockManager, 'request'>;
  readonly passkeys?: Passkeys;
  /** Default: here, in WebAssembly. */
  readonly stretch?: Stretch;
  /** Whenever the key is forgotten or replaced: what was opened with it has to go, too. */
  readonly onLock?: () => void;
}

const markerLabel = 'vault';
const recoveryLabel = 'recovery';
const deviceLabel = 'device.';
const codeSeconds = 600;
/** How long the passkey alone will do. */
const passphraseEveryMs = 7 * 24 * 60 * 60_000;

/**
 * The key to an app's data. On the device it lies only wrapped; unlocked, it lives in memory as a key that WebCrypto
 * uses but gives to no script, until the page is left or `lock` is called.
 */
export class Keyring {
  readonly #options: KeyringOptions;
  readonly #passkeys: Passkeys;
  readonly #place: string;
  #format: Format | undefined;
  /**
   * Whether the backend's data is this vault's and its key the present one. Asked once per unlocking and session: whoever
   * changes the key ends all other accesses first, so no device can miss it without being let in anew.
   */
  #checked: { readonly session: string; readonly result: Promise<void> } | undefined;

  constructor(options: KeyringOptions) {
    this.#options = options;
    this.#passkeys = options.passkeys ?? browserPasskeys;
    this.#place = `vault:${options.name}`;
  }

  async state(): Promise<VaultState> {
    const kept = await this.#kept();
    if (!kept) return 'none';
    return this.#format && isSame(this.#format, kept) ? 'unlocked' : 'locked';
  }

  /**
   * For encrypting and decrypting what stays on this device; the backend is not asked. Throws `locked`, also if another
   * tab has changed or removed the vault since.
   */
  async localFormat(): Promise<Format> {
    if ((await this.state()) !== 'unlocked' || !this.#format) {
      this.lock();
      throw new VaultError('locked', 'The app is locked. Unlock it first.');
    }
    return this.#format;
  }

  /** The same for what the backend keeps: makes sure first that its data belongs to this vault. */
  async format(): Promise<Format> {
    const format = await this.localFormat();
    const session = await this.#options.backend.session();
    if (this.#checked?.session !== session) {
      const result = this.#belongs(format);
      const checked = { session, result };
      this.#checked = checked;
      result.catch(() => {
        if (this.#checked === checked) this.#checked = undefined;
      });
    }
    await this.#checked?.result;
    return format;
  }

  /** Makes a new vault. For the person's first device only: the others join it. */
  create(passphrase: string): Promise<void> {
    checkStrength(passphrase);
    return this.#alone(async () => {
      const { backend, store } = this.#options;
      const space = await backend.space();
      if ((await this.#kept()) || (await backend.get(markerLabel)) || (await backend.hasData())) {
        throw vaultExists();
      }
      const vaultId = random(16);
      const kept = await lockedBy(
        passphrase,
        vaultId,
        [await newKey(['encrypt'])],
        space,
        this.#options.stretch,
      );
      // Kept before the backend hears of it: the other way round, a crash in between would leave a vault that nobody
      // can open. A vault the backend does not know yet is announced later (#check).
      await store.set(this.#place, kept);
      const format = await openWith(kept, await this.#lockKey(kept, { passphrase }));
      try {
        if (!(await backend.put(markerLabel, 0, await format.marker()))) {
          await store.delete(this.#place);
          throw vaultExists();
        }
      } catch (error) {
        if (error instanceof VaultError) throw error;
        // Not reached: it stays, and will be announced.
      }
      this.#use(format);
    });
  }

  async unlock(proof: Proof): Promise<void> {
    await this.#alone(async () => {
      const kept = await this.#needed();
      if ('passkey' in proof && Math.abs(Date.now() - kept.typedAt) > passphraseEveryMs) {
        throw new VaultError(
          'passphrase_needed',
          'It has been a week: type the passphrase once, so that you still know it.',
        );
      }
      const format = await openWith(kept, await this.#lockKey(kept, proof));
      if ('passphrase' in proof) {
        await this.#options.store.set(this.#place, { ...kept, typedAt: Date.now() });
      }
      this.#use(format);
    });
  }

  /** Forgets the key until the next `unlock`. */
  lock(): void {
    this.#format = undefined;
    this.#checked = undefined;
    this.#options.onLock?.();
  }

  async changePassphrase(proof: Proof, passphrase: string): Promise<void> {
    checkStrength(passphrase);
    await this.#alone(async () => {
      const { kept, lock, vaultId } = await this.#opened(proof);
      const wrapped = await wrapByPassphrase(lock, passphrase, vaultId, this.#options.stretch);
      await this.#options.store.set(this.#place, {
        ...kept,
        passphrase: wrapped,
        typedAt: Date.now(),
      });
    });
  }

  passkeysWork(): Promise<boolean> {
    return this.#passkeys.work();
  }

  async hasPasskey(): Promise<boolean> {
    return (await this.#kept())?.passkey !== undefined;
  }

  /** Lets a passkey unlock the vault on this device. Throws `passkey_failed` if it cannot protect a key. */
  async addPasskey(proof: Proof, person: string): Promise<void> {
    await this.#alone(async () => {
      const { kept, lock, vaultId } = await this.#opened(proof);
      const salt = random(32);
      const { id, secret } = await this.#passkeys.create(this.#options.appName, person, salt);
      const by = await wrappingKey(secret, 'passkey');
      secret.fill(0);
      const wrapped = toBase64url(await wrapOne(lock, by, 'passkey', vaultId, id));
      const passkey = { id: toBase64url(id), salt: toBase64url(salt), wrapped };
      await this.#options.store.set(this.#place, { ...kept, passkey });
    });
  }

  /** The passkey stays in the authenticator, where only the person can remove it, but opens nothing any more. */
  async removePasskey(): Promise<void> {
    await this.#alone(async () => {
      const { passkey: _, ...kept } = await this.#needed();
      await this.#options.store.set(this.#place, kept);
    });
  }

  /**
   * The way back in once every device is lost. Shown once; it replaces the one before. If it throws because the backend
   * did not answer, the one before may have ended all the same: make another as soon as it answers.
   */
  createRecoveryKey(proof: Proof): Promise<string> {
    return this.#alone(async () => {
      const { vaultId, keys } = await this.#carried(proof);
      const secret = random(32);
      const by = await wrappingKey(secret, 'recovery');
      const body = await wrapKeys(vaultId, keys, by, 'recovery');
      const { backend } = this.#options;
      const before = await backend.get(recoveryLabel);
      const arrived = await backend
        .put(recoveryLabel, before?.rev ?? 0, body)
        .catch(async (error) => {
          // Perhaps only the answer was lost. Then the old key has ended, and this one must be shown.
          const now = await backend.get(recoveryLabel).catch(() => null);
          if (now && toHex(now.body) === toHex(body)) return true;
          throw error;
        });
      if (!arrived) {
        throw new VaultError('bad_code', 'Another device has just made a recovery key. Try again.');
      }
      return writeRecoveryKey(secret);
    });
  }

  /** Brings the vault to this device. */
  async restore(recoveryKey: string, passphrase: string): Promise<void> {
    checkStrength(passphrase);
    const secret = readRecoveryKey(recoveryKey);
    await this.#receive(secret, recoveryLabel, 'recovery', passphrase);
  }

  /** Lets one more device in. */
  createDeviceCode(proof: Proof): Promise<DeviceCode> {
    return this.#alone(async () => {
      const { backend } = this.#options;
      const { vaultId, keys } = await this.#carried(proof);
      const secret = random(32);
      const label = await deviceLabelOf(secret);
      const by = await wrappingKey(secret, 'device-code');
      const body = await wrapKeys(vaultId, keys, by, 'device-code');
      const expiresAt = Math.floor(Date.now() / 1000) + codeSeconds;
      await backend.put(label, 0, body, codeSeconds);
      return {
        code: writeDeviceCode(secret, backend.address),
        expiresAt,
        // A few seconds early: it ends by the backend's clock, and one that ended by itself was not used.
        used: async () => Date.now() / 1000 < expiresAt - 5 && (await backend.get(label)) === null,
        cancel: () => backend.delete(label),
      };
    });
  }

  /** Brings the vault to this device with a code another device shows. The code works once. */
  async join(code: string, passphrase: string): Promise<void> {
    checkStrength(passphrase);
    const { secret, address } = readDeviceCode(code);
    if (address !== this.#options.backend.address) {
      throw new VaultError('bad_code', `This code belongs to ${address}. Connect there first.`);
    }
    const label = await deviceLabelOf(secret);
    await this.#receive(secret, label, 'device-code', passphrase);
    // The vault is here, and the code ends by itself.
    await this.#options.backend.delete(label).catch(() => {});
  }

  /**
   * For a device that is lost or given away: ends the access of all others and changes the key. Whatever is written from
   * now on, they cannot read, even if they got at it. Who is still to have access joins again; the recovery key ends as
   * well, so make a new one right away.
   */
  async removeOtherDevices(proof: Proof): Promise<void> {
    await this.#alone(async () => {
      const { backend, store } = this.#options;
      const { kept, lock, vaultId, keys } = await this.#carried(proof);
      // Before the new key exists, so that nobody can go on writing with the old one.
      await backend.endOthers();
      const all = [...keys, await newKey(['encrypt'])];
      const changed = { ...kept, keys: toBase64url(await wrapKeys(vaultId, all, lock, 'device')) };
      await store.set(this.#place, changed);
      const format = await openWith(changed, lock);
      this.#use(format);
      await this.#check(format);
    });
  }

  /**
   * Binds the vault to the data the backend has now: for a person whose backend was set up anew, or who goes to another
   * one. Only the person knows that it is theirs, so ask them. Throws `other_vault` if there is data already.
   */
  async moveHere(proof: Proof): Promise<void> {
    await this.#alone(async () => {
      const { backend } = this.#options;
      const { kept, lock } = await this.#opened(proof);
      const space = await backend.space();
      const format = await openWith(kept, lock);
      const { marker } = await this.#compare(format);
      if (!marker && (await backend.hasData())) throw otherVault();
      await this.#check(format);
      await this.#options.store.set(this.#place, { ...kept, space });
    });
  }

  /** Removes the vault from this device. Without another device or the recovery key, everything is lost. */
  async forget(): Promise<void> {
    await this.#alone(() => this.#options.store.delete(this.#place));
    this.lock();
  }

  /** Whether the vault may be used with the backend as it is now. Whatever is missing there or here is added. */
  async #belongs(format: Format): Promise<void> {
    const bound = await this.#isBound(await this.#needed());
    const { says } = await this.#compare(format);
    if (bound && says === 'same') return;
    // Not beside a tab that is just making a recovery key: what has to be repaired is removed (#check).
    await this.#alone(async () => {
      const kept = await this.#needed();
      const space = await this.#options.backend.space();
      await this.#check(format);
      if (kept.space === undefined) await this.#options.store.set(this.#place, { ...kept, space });
    });
  }

  /**
   * False for a vault from before spaces were kept. Throws if the backend's data is somebody else's: to a new person's
   * empty space the vault would announce itself, and lock them out of their own.
   */
  async #isBound({ space }: Kept): Promise<boolean> {
    if (space === undefined) return false;
    if (space !== (await this.#options.backend.space())) throw otherVault();
    return true;
  }

  /** Throws unless the backend's data is this vault's, and its key still the present one or an older one. */
  async #compare(format: Format) {
    const marker = await this.#options.backend.get(markerLabel);
    const says = marker ? await format.readMarker(marker.body) : 'outdated';
    if (says === 'key_changed') {
      throw new VaultError('key_changed', 'Another device has changed the key. Join again.');
    }
    if (says === 'other_vault') {
      throw otherVault();
    }
    return { marker, says };
  }

  /** The same, and tells the backend if it does not know the vault or its present key yet. Within `#alone` only. */
  async #check(format: Format): Promise<void> {
    const { backend } = this.#options;
    // Again if another device was faster.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { marker, says } = await this.#compare(format);
      if (says === 'same') return;
      // The backend does not know the vault, or not its new key yet: a request got lost, or the backend is new.
      if (marker) {
        // What was wrapped for others holds the old key. First, or a lost request would leave it there for good.
        for (const label of await backend.labels()) {
          if (label === recoveryLabel || label.startsWith(deviceLabel)) await backend.delete(label);
        }
      }
      if (await backend.put(markerLabel, marker?.rev ?? 0, await format.marker())) return;
    }
    throw new VaultError('other_vault', 'The data there keeps changing its vault. Try again.');
  }

  /** Takes over the vault from an envelope on the backend. */
  #receive(secret: Bytes, label: string, purpose: Purpose, passphrase: string): Promise<void> {
    return this.#alone(async () => {
      const bad = () => new VaultError('bad_code', 'This code is wrong, or it was used or ended.');
      const space = await this.#options.backend.space();
      const envelope = await this.#options.backend.get(label);
      if (!envelope) throw bad();
      const by = await wrappingKey(secret, purpose);
      const { vaultId, keys } = await unwrapKeys(envelope.body, by, purpose, 'carry').catch(() => {
        throw bad();
      });
      const before = await this.#kept();
      if (before && toHex(vaultIdOf(before)) !== toHex(vaultId)) throw vaultExists();
      const kept = await lockedBy(passphrase, vaultId, keys, space, this.#options.stretch);
      const format = await openWith(kept, await this.#lockKey(kept, { passphrase }));
      // An envelope from before a change of the key would bring this device nothing.
      await this.#check(format);
      await this.#options.store.set(this.#place, kept);
      this.#use(format);
    });
  }

  #use(format: Format): void {
    this.lock();
    this.#format = format;
  }

  #lockKey(kept: Kept, proof: Proof): Promise<CryptoKey> {
    return lockKey(kept, proof, this.#passkeys, this.#options.stretch);
  }

  async #kept(): Promise<Kept | undefined> {
    const kept = (await this.#options.store.get(this.#place)) as Kept | undefined;
    return kept?.format === 'hestia-key-v1' ? kept : undefined;
  }

  async #needed(): Promise<Kept> {
    const kept = await this.#kept();
    if (!kept) throw new VaultError('no_vault', 'There is no vault on this device yet.');
    return kept;
  }

  /** The lock key in a form that can be wrapped anew. */
  async #opened(proof: Proof): Promise<{ kept: Kept; lock: CryptoKey; vaultId: Bytes }> {
    const kept = await this.#needed();
    const lock = await this.#lockKey(kept, proof);
    return { kept, lock, vaultId: vaultIdOf(kept) };
  }

  /**
   * The vault's keys in a form that can be wrapped anew, for others. Only if they are the present ones: a device that was
   * removed must not replace a good recovery key with one that opens nothing, nor end the access of those that have it.
   */
  async #carried(proof: Proof) {
    const opened = await this.#opened(proof);
    await this.#isBound(opened.kept);
    await this.#check(await openWith(opened.kept, opened.lock));
    const { keys } = await unwrapKeys(
      fromBase64url(opened.kept.keys),
      opened.lock,
      'device',
      'carry',
    );
    return { ...opened, keys };
  }

  #alone<T>(work: () => Promise<T>): Promise<T> {
    return this.#options.locks.request(this.#place, work) as Promise<T>;
  }
}

const vaultExists = () =>
  new VaultError('vault_exists', 'This app has a vault already. Join it from another device.');

const otherVault = () =>
  new VaultError(
    'other_vault',
    'The key on this device is for other data. Perhaps somebody else is signed in, or the server is a new one.',
  );

const vaultIdOf = (kept: Kept): Bytes => fromBase64url(kept.keys).slice(0, 16);

const isSame = (format: Format, kept: Kept) =>
  toHex(format.vaultId) === toHex(vaultIdOf(kept)) &&
  format.generation === keysIn(fromBase64url(kept.keys));

/** What a device keeps of a vault that has just come to it. */
async function lockedBy(
  passphrase: string,
  vaultId: Bytes,
  keys: readonly CryptoKey[],
  space: string,
  by: Stretch | undefined,
): Promise<Kept> {
  const lock = await newKey(['wrapKey', 'unwrapKey']);
  return {
    format: 'hestia-key-v1',
    keys: toBase64url(await wrapKeys(vaultId, keys, lock, 'device')),
    passphrase: await wrapByPassphrase(lock, passphrase, vaultId, by),
    typedAt: Date.now(),
    space,
  };
}

const parameters = (salt: Bytes, memory: number, passes: number) =>
  [salt, uint32(memory), uint32(passes)] as const;

async function wrapByPassphrase(
  lock: CryptoKey,
  passphrase: string,
  vaultId: Bytes,
  stretchedBy: Stretch | undefined,
) {
  const { memory, passes } = stretching;
  const salt = random(16);
  const by = await stretch(passphrase, { salt, memory, passes }, stretchedBy);
  const bound = parameters(salt, memory, passes);
  const wrapped = await wrapOne(lock, by, 'passphrase', vaultId, ...bound);
  return { salt: toBase64url(salt), memory, passes, wrapped: toBase64url(wrapped) };
}

/** The lock key, if the proof is good. */
async function lockKey(
  kept: Kept,
  proof: Proof,
  passkeys: Passkeys,
  stretchedBy: Stretch | undefined,
): Promise<CryptoKey> {
  const vaultId = vaultIdOf(kept);
  if ('passphrase' in proof) {
    const { memory, passes, wrapped } = kept.passphrase;
    const salt = fromBase64url(kept.passphrase.salt);
    const by = await stretch(proof.passphrase, { salt, memory, passes }, stretchedBy);
    const bound = parameters(salt, memory, passes);
    return unwrapOne(fromBase64url(wrapped), by, 'lock', 'passphrase', vaultId, ...bound).catch(
      () => {
        throw new VaultError('wrong_passphrase', 'This is not the passphrase.');
      },
    );
  }
  if (!kept.passkey) throw new VaultError('passkey_failed', 'This device has no passkey for it.');
  const id = fromBase64url(kept.passkey.id);
  const secret = await passkeys.secret(id, fromBase64url(kept.passkey.salt));
  const by = await wrappingKey(secret, 'passkey');
  secret.fill(0);
  const wrapped = fromBase64url(kept.passkey.wrapped);
  return unwrapOne(wrapped, by, 'lock', 'passkey', vaultId, id).catch(() => {
    throw new VaultError('passkey_failed', 'This passkey does not open it.');
  });
}

/** The vault's keys, ready for use and for nothing else. */
async function openWith(kept: Kept, lock: CryptoKey): Promise<Format> {
  const { vaultId, keys } = await unwrapKeys(fromBase64url(kept.keys), lock, 'device', 'use');
  return new Format(vaultId, keys);
}

/** The backend sees it, so it says nothing about the secret but which package is meant. */
async function deviceLabelOf(secret: Bytes): Promise<string> {
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const info = utf8('hestia-key-v1/device-label');
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info },
    material,
    128,
  );
  return deviceLabel + toHex(new Uint8Array(bits));
}

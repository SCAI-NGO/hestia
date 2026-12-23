// SPDX-License-Identifier: Apache-2.0
import {
  type Backend,
  type DeviceCode,
  type Format,
  fromBase64url,
  Keyring,
  type KeyringOptions,
  type Proof,
  readDeviceCode as readCode,
  toBase64url,
  VaultError,
  type VaultState,
} from 'hestia-vault';
import type { Api } from './api.ts';
import type { RawBlobs } from './blobs.ts';
import type { Envelopes } from './envelopes.ts';
import { HestiaError } from './http.ts';
import { signedOut } from './oauth.ts';
import type { RawRecords } from './raw-records.ts';

/**
 * The key to the app's data. Without it nothing is read or written: everything is encrypted on this device, and the
 * server never gets the key. After every page load the vault is locked again.
 */
export interface Vault {
  /** `none`: there is no vault on this device yet. Create one, or join the one from another device. */
  state(): Promise<VaultState>;
  /** For the person's first device. Throws `vault_exists` if the app has data already: then `join` or `restore`. */
  create(passphrase: string): Promise<void>;
  /** With a passkey, the passphrase is still asked for once a week: `passphrase_needed`. */
  unlock(proof: Proof): Promise<void>;
  /** Do it as well when nobody has used the app for a while. */
  lock(): void;
  changePassphrase(proof: Proof, passphrase: string): Promise<void>;

  /** Whether it makes sense to offer a passkey. Whether one can protect the key shows only when it is added. */
  passkeysWork(): Promise<boolean>;
  hasPasskey(): Promise<boolean>;
  /** Lets a passkey unlock this device. `userName` is shown by the browser. Throws `passkey_failed` if it cannot. */
  addPasskey(proof: Proof, userName: string): Promise<void>;
  removePasskey(): Promise<void>;

  /**
   * The way back in when every device is lost. Show it once, to be written down; it ends the one before. After an
   * `unreachable` the one before may have ended as well: tell the person, and make another once the server answers.
   */
  createRecoveryKey(proof: Proof): Promise<string>;
  restore(recoveryKey: string, passphrase: string): Promise<void>;

  /** Lets another device in, best as a QR code. It works once, for ten minutes. */
  createDeviceCode(proof: Proof): Promise<DeviceCode>;
  /** On the new device, once it is signed in. `passphrase` is for this device and may be another one. */
  join(code: string, passphrase: string): Promise<void>;
  /**
   * For a lost device: ends the access of all others and changes the key, so that they can read nothing new. It
   * also signs the person out of Hestia in every browser; to connect again, Hestia asks for the password. They can join
   * again. The recovery key ends as well: make a new one right away.
   */
  removeOtherDevices(proof: Proof): Promise<void>;
  /**
   * After `other_vault`: the vault is for the data of whoever used this device before, or of a server that has been set
   * up anew. If the person says it is theirs, this takes it to the server and account they are signed in to now. Throws
   * `other_vault` again if there is data already.
   */
  moveHere(proof: Proof): Promise<void>;
  /** Removes the vault from this device. What is on the server stays. */
  forget(): Promise<void>;

  /** Encrypts what the app keeps on this device, such as a cache or a draft. Works without the server. */
  seal(name: string, value: unknown): Promise<Uint8Array<ArrayBuffer>>;
  /** What `seal` has encrypted under this name. Throws `unreadable` for anything else. */
  open(name: string, sealed: Uint8Array<ArrayBuffer>): Promise<unknown>;
}

/** Which server a device code belongs to, so that a new device can sign in there. Null if the text is no such code. */
export function readDeviceCode(text: string): { readonly address: string } | null {
  try {
    return { address: readCode(text).address };
  } catch {
    return null;
  }
}

/** Turns the vault's errors into the SDK's own, so that an app has to know one kind only. */
export async function translated<T>(work: () => Promise<T> | T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof VaultError) throw new HestiaError(error.code, error.message);
    throw error;
  }
}

/** What the vault needs of the server. */
export function backendOf(
  address: string,
  api: Api,
  envelopes: Envelopes,
  records: RawRecords,
  blobs: RawBlobs | undefined,
  { session, space }: { session: () => Promise<string>; space: () => Promise<string | undefined> },
): Backend {
  return {
    address,
    async get(label) {
      // Asked first whether there is one: browsers write every 404 into the console as an error.
      if (!(await envelopes.list()).some((envelope) => envelope.label === label)) return null;
      const envelope = await envelopes.get(label);
      return envelope && { rev: envelope.rev, body: fromBase64url(envelope.body) };
    },
    async put(label, base, body, expiresIn) {
      const content = { base, body: toBase64url(body), ...(expiresIn && { expiresIn }) };
      return (await envelopes.put(label, content)).status === 'ok';
    },
    delete: (label) => envelopes.delete(label),
    labels: async () => (await envelopes.list()).map(({ label }) => label),
    hasData: async () =>
      (await records.changes({ since: 0, bodies: false })).records.length > 0 ||
      ((await blobs?.list())?.blobs.length ?? 0) > 0,
    session,
    async space() {
      const name = await space();
      if (name === undefined) throw signedOut();
      return name;
    },
    async endOthers() {
      await api('/connections/end-others', { method: 'POST' }, [204]);
    },
  };
}

/** The vault for the app, and what the records and files need of it. */
export function vaultOf(options: KeyringOptions): { vault: Vault; format: () => Promise<Format> } {
  const keyring = new Keyring(options);
  const vault: Vault = {
    state: () => keyring.state(),
    create: (passphrase) => translated(() => keyring.create(passphrase)),
    unlock: (proof) => translated(() => keyring.unlock(proof)),
    lock: () => keyring.lock(),
    changePassphrase: (proof, passphrase) =>
      translated(() => keyring.changePassphrase(proof, passphrase)),
    passkeysWork: () => keyring.passkeysWork(),
    hasPasskey: () => keyring.hasPasskey(),
    addPasskey: (proof, userName) => translated(() => keyring.addPasskey(proof, userName)),
    removePasskey: () => translated(() => keyring.removePasskey()),
    createRecoveryKey: (proof) => translated(() => keyring.createRecoveryKey(proof)),
    restore: (recoveryKey, passphrase) =>
      translated(() => keyring.restore(recoveryKey, passphrase)),
    createDeviceCode: (proof) => translated(() => keyring.createDeviceCode(proof)),
    join: (code, passphrase) => translated(() => keyring.join(code, passphrase)),
    removeOtherDevices: (proof) => translated(() => keyring.removeOtherDevices(proof)),
    moveHere: (proof) => translated(() => keyring.moveHere(proof)),
    forget: () => keyring.forget(),
    seal: (name, value) =>
      translated(async () => (await keyring.localFormat()).sealLocal(name, value)),
    open: (name, sealed) =>
      translated(async () => (await keyring.localFormat()).openLocal(name, sealed)),
  };
  return { vault, format: () => translated(() => keyring.format()) };
}

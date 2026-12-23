// SPDX-License-Identifier: AGPL-3.0-only
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import * as v from 'valibot';
import type { ServiceEntry } from './services.ts';

/** Where this home link belongs. */
const Home = v.object({
  server: v.string(),
  id: v.string(),
  name: v.string(),
  credential: v.string(),
});
export type Home = v.InferOutput<typeof Home>;

/** One app that may come in, with what it may use. ID and key are base64url. */
const Link = v.object({
  id: v.string(),
  name: v.string(),
  key: v.string(),
  services: v.array(v.string()),
  /** Where this program calls for the app: https origins, or `anyTarget`. Those not approved wait for an answer. */
  targets: v.array(v.object({ origin: v.string(), approved: v.boolean() })),
});
export type LinkEntry = v.InferOutput<typeof Link>;

const Service = v.object({
  id: v.string(),
  name: v.string(),
  address: v.string(),
  classes: v.array(v.string()),
  header: v.exactOptional(v.object({ name: v.string(), value: v.string() })),
});

const Content = v.object({
  home: v.nullable(Home),
  services: v.array(Service),
  links: v.array(Link),
});
export interface Content {
  home: Home | null;
  services: ServiceEntry[];
  links: LinkEntry[];
}

const File = v.object({
  version: v.literal(1),
  password: v.nullable(v.object({ salt: v.string(), check: v.string() })),
  /** Exactly one of the two. */
  content: v.exactOptional(Content),
  sealed: v.exactOptional(v.object({ nonce: v.string(), content: v.string() })),
});
type File = v.InferOutput<typeof File>;

/** Half a second and 128 MiB for every guess. */
const cost = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 };

export class Locked extends Error {
  override readonly name = 'Locked';
}

/**
 * Everything the program keeps, in one file that only its user can read. With `asksAfterRestart` the content is
 * encrypted with a key made of the password, and unreadable until somebody enters it.
 */
export class Store {
  readonly #path: string;
  #password: File['password'];
  #content: Content | undefined;
  /** Set while the content is kept encrypted and open. */
  #key: Buffer | undefined;
  #sealed: File['sealed'];
  readonly #services: ServiceEntry[] | undefined;
  readonly #listeners = new Set<() => void>();

  /** `services` are those of a configuration file, which count instead of what is kept here. */
  constructor(folder: string, services?: ServiceEntry[]) {
    this.#services = services;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o700);
    this.#path = join(folder, 'sidecar.json');
    const file: File = existsSync(this.#path)
      ? v.parse(File, JSON.parse(readFileSync(this.#path, 'utf8')))
      : { version: 1, password: null, content: { home: null, services: [], links: [] } };
    this.#password = file.password;
    this.#content = file.content && this.#withServices(file.content);
    this.#sealed = file.sealed;
  }

  get locked(): boolean {
    return !this.#content;
  }
  get hasPassword(): boolean {
    return this.#password !== null;
  }
  get asksAfterRestart(): boolean {
    return this.#sealed !== undefined;
  }
  get servicesAreFixed(): boolean {
    return this.#services !== undefined;
  }
  /** Throws `Locked`. */
  get content(): Readonly<Content> {
    if (!this.#content) throw new Locked('Enter the password first.');
    return this.#content;
  }

  /** Keeps the change before anybody hears of it. */
  update(change: Partial<Content>): void {
    this.#content = this.#withServices({ ...this.content, ...change });
    this.#save();
    for (const listener of this.#listeners) listener();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async isPassword(password: string): Promise<boolean> {
    return (await this.#keyOf(password)) !== null;
  }

  /** The one for the pages and, if so chosen, for the keys on the disk. */
  async setPassword(password: string): Promise<void> {
    void this.content;
    const salt = randomBytes(16);
    const { key, check } = await derive(password, salt);
    this.#password = { salt: salt.toString('base64'), check: check.toString('base64') };
    if (this.asksAfterRestart) this.#key = key;
    this.#save();
  }

  /** False for a wrong password. */
  async unlock(password: string): Promise<boolean> {
    const key = await this.#keyOf(password);
    if (!key) return false;
    if (this.#content || !this.#sealed) return true;
    const sealed = Buffer.from(this.#sealed.content, 'base64');
    const opening = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(this.#sealed.nonce, 'base64'),
    ).setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([opening.update(sealed.subarray(0, -16)), opening.final()]);
    this.#content = this.#withServices(v.parse(Content, JSON.parse(plain.toString())));
    this.#key = key;
    for (const listener of this.#listeners) listener();
    return true;
  }

  /** Whether the password is needed after every restart. False if it is the wrong one. */
  async askAfterRestart(password: string, on: boolean): Promise<boolean> {
    void this.content;
    const key = await this.#keyOf(password);
    if (!key) return false;
    this.#key = on ? key : undefined;
    this.#save();
    return true;
  }

  #withServices(content: Content): Content {
    return this.#services ? { ...content, services: this.#services } : content;
  }

  async #keyOf(password: string): Promise<Buffer | null> {
    if (!this.#password) return null;
    const { key, check } = await derive(password, Buffer.from(this.#password.salt, 'base64'));
    return timingSafeEqual(check, Buffer.from(this.#password.check, 'base64')) ? key : null;
  }

  #save(): void {
    const plain = JSON.stringify(this.content);
    this.#sealed = this.#key && seal(this.#key, plain);
    const file: File = {
      version: 1,
      password: this.#password,
      ...(this.#sealed ? { sealed: this.#sealed } : { content: this.content }),
    };
    // Beside it first: whatever happens in between, one whole file is there.
    const beside = `${this.#path}.new`;
    const handle = openSync(beside, 'w', 0o600);
    try {
      writeSync(handle, JSON.stringify(file, null, 2));
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    replace(this.#path, beside);
  }
}

/**
 * Puts the new file in the place of the old one, and writes zeros over that: it may hold keys that have been taken
 * back, or that are encrypted from now on. No promise on SSDs and where snapshots are made, which keep what was there.
 */
function replace(path: string, by: string): void {
  const old = existsSync(path) ? openSync(path, 'r+') : undefined;
  try {
    renameSync(by, path);
    // Only once the new one is there for good, whatever happens now.
    sync(dirname(path));
    if (old === undefined) return;
    const { nlink, size } = fstatSync(old);
    // Under a second name it is somebody's copy.
    if (nlink > 0) return;
    writeSync(old, Buffer.alloc(size), 0, size, 0);
    fsyncSync(old);
  } finally {
    if (old !== undefined) closeSync(old);
  }
}

function sync(folder: string): void {
  const handle = openSync(folder, 'r');
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

function seal(key: Buffer, plain: string): NonNullable<File['sealed']> {
  const nonce = randomBytes(12);
  const sealing = createCipheriv('aes-256-gcm', key, nonce);
  const content = Buffer.concat([sealing.update(plain), sealing.final(), sealing.getAuthTag()]);
  return { nonce: nonce.toString('base64'), content: content.toString('base64') };
}

/** Two independent halves: what recognises the password says nothing about the key. */
function derive(password: string, salt: Buffer): Promise<{ key: Buffer; check: Buffer }> {
  // As the pages of Hestia do it, so that an accent is the same on every system.
  const typed = password.replace(/\p{Zs}/gu, ' ').normalize('NFC');
  return new Promise((resolve, reject) =>
    scrypt(typed, salt, 64, cost, (error, both) =>
      error ? reject(error) : resolve({ key: both.subarray(0, 32), check: both.subarray(32) }),
    ),
  );
}

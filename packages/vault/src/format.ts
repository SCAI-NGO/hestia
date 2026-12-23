// SPDX-License-Identifier: Apache-2.0

// How content is encrypted: `hestia-ref-v1`, written down in the README, with examples in test-vectors.json. Changing a
// byte here makes everything stored before unreadable.
import { createSHA256 } from 'hash-wasm';
import {
  type Bytes,
  equal,
  joined,
  random,
  readUint32,
  toHex,
  uint32,
  uint64,
  utf8,
} from './bytes.ts';
import { VaultError } from './errors.ts';
import { padPlaintext, unpadPlaintext } from './padding.ts';

const format = 'hestia-ref-v1';
const nonceBytes = 12;
const tagBytes = 16;
/** The most bytes of JSON one record can hold, the name of its key included. Anything larger belongs into a file. */
export const largestValue = 1_048_576;
/** How much of a file is encrypted as one piece. */
export const chunkBytes = 4 * 1_048_576;
/** What comes before the first piece: which key it is. */
const blobHeaderBytes = 4;

/** What a record says: its value, or that it was deleted. */
export type Content = { readonly value: unknown } | { readonly deleted: true };

/** The names a record has outside, 16 bytes each. */
export interface Ref {
  readonly collection: Bytes;
  readonly id: Bytes;
}

/** Says which vault a backend's data belongs to, and which of its keys is the present one. */
export const markerBytes = 16 + 4 + 32;

/** A file that has been read once. */
export interface FileToSeal {
  readonly id: Bytes;
  readonly content: Blob;
  /** The SHA-256 of each piece. */
  readonly prints: readonly string[];
}

/**
 * Encrypts and decrypts with the keys of one vault. The newest key, the last one, encrypts; the older ones are for what
 * was encrypted before the key was changed.
 */
export class Format {
  readonly vaultId: Bytes;
  readonly #keys: readonly CryptoKey[];
  readonly #derived = new Map<string, Promise<CryptoKey>>();

  /** `keys` are HKDF keys. */
  constructor(vaultId: Bytes, keys: readonly CryptoKey[]) {
    this.vaultId = vaultId;
    this.#keys = keys;
  }

  /** The number of the present key, from 1. */
  get generation(): number {
    return this.#keys.length;
  }

  #derive(generation: number, info: string, use: 'HMAC' | 'AES-GCM'): Promise<CryptoKey> {
    const secret = this.#keys[generation - 1];
    if (!secret) throw unreadable();
    const name = `${generation}/${info}`;
    let key = this.#derived.get(name);
    if (!key) {
      key = crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: this.vaultId, info: utf8(`${format}/${info}`) },
        secret,
        // The length has to be named: WebCrypto would take 512 bits for HMAC.
        use === 'HMAC' ? { name: use, hash: 'SHA-256', length: 256 } : { name: use, length: 256 },
        false,
        use === 'HMAC' ? ['sign'] : ['encrypt', 'decrypt'],
      );
      this.#derived.set(name, key);
    }
    return key;
  }

  /** IDs come from the first key for ever: with another one, no record would be found any more. */
  async #name(...parts: Uint8Array[]): Promise<Bytes> {
    const ids = await this.#derive(1, 'ids', 'HMAC');
    return new Uint8Array(await crypto.subtle.sign('HMAC', ids, joined(...parts))).slice(0, 16);
  }

  collectionId(collection: string): Promise<Bytes> {
    return this.#name(Uint8Array.of(1), utf8(collection));
  }

  async ref(collection: string, key: string): Promise<Ref> {
    const collectionId = await this.collectionId(collection);
    const id = await this.#name(Uint8Array.of(2), collectionId, utf8(key));
    return { collection: collectionId, id };
  }

  /** What the ciphertext is bound to, so that nobody can pass it off as another record, revision or a deletion. */
  #bound({ collection, id }: Ref, rev: number, deleted: boolean): Bytes {
    if (!Number.isSafeInteger(rev) || rev < 1) throw new RangeError('Not a revision.');
    const kind = Uint8Array.of(deleted ? 1 : 0);
    return joined(utf8(format), this.vaultId, collection, id, uint64(rev), kind);
  }

  /** Encrypts what a record says. Every new content needs a new `rev`. */
  async seal(collection: string, key: string, rev: number, content: Content): Promise<Bytes> {
    const deleted = 'deleted' in content;
    const additionalData = this.#bound(await this.ref(collection, key), rev, deleted);
    if (!deleted && JSON.stringify(content.value) === undefined) {
      throw new TypeError('JSON cannot hold this value.');
    }
    const json = utf8(JSON.stringify(deleted ? [key] : [key, content.value]));
    if (json.length > largestValue) {
      throw new VaultError('too_large', 'This is too long: a record can hold at most 1 MiB.');
    }
    const iv = random(nonceBytes);
    const secret = await this.#derive(this.generation, `collection/${collection}`, 'AES-GCM');
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      secret,
      padPlaintext(json),
    );
    return joined(uint32(this.generation), iv, new Uint8Array(sealed));
  }

  /** Throws `unreadable` unless this vault sealed `body` for just this record, revision and kind. */
  async open(
    collection: string,
    id: Bytes,
    rev: number,
    deleted: boolean,
    body: Bytes,
  ): Promise<{ key: string } & Content> {
    try {
      const ref = { collection: await this.collectionId(collection), id };
      const secret = await this.#derive(readUint32(body), `collection/${collection}`, 'AES-GCM');
      const opened = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: body.slice(4, 4 + nonceBytes),
          additionalData: this.#bound(ref, rev, deleted),
        },
        secret,
        body.slice(4 + nonceBytes),
      );
      const json = unpadPlaintext(new Uint8Array(opened));
      const [key, value] = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
      // The device that wrote it may have been wrong about the name, or about its ID.
      if (typeof key !== 'string' || !equal((await this.ref(collection, key)).id, id)) {
        throw unreadable();
      }
      return deleted ? { key, deleted } : { key, value };
    } catch {
      // One reason for all, without the cause: a message of JSON.parse would quote the content.
      throw unreadable();
    }
  }

  /** Encrypts what stays on this device, such as a cache or a draft. `name` says what it is, and is bound to it. */
  async sealLocal(name: string, value: unknown): Promise<Bytes> {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('JSON cannot hold this value.');
    const iv = random(nonceBytes);
    const secret = await this.#derive(this.generation, 'local', 'AES-GCM');
    const sealed = await crypto.subtle.encrypt(
      this.#local(iv, name),
      secret,
      padPlaintext(utf8(json)),
    );
    return joined(uint32(this.generation), iv, new Uint8Array(sealed));
  }

  async openLocal(name: string, body: Bytes): Promise<unknown> {
    try {
      const secret = await this.#derive(readUint32(body), 'local', 'AES-GCM');
      const params = this.#local(body.slice(4, 4 + nonceBytes), name);
      const opened = await crypto.subtle.decrypt(params, secret, body.slice(4 + nonceBytes));
      return JSON.parse(new TextDecoder().decode(unpadPlaintext(new Uint8Array(opened))));
    } catch {
      throw unreadable();
    }
  }

  #local(iv: Bytes, name: string): AesGcmParams {
    const additionalData = joined(utf8(`${format}/local`), this.vaultId, utf8(name));
    return { name: 'AES-GCM', iv, additionalData };
  }

  /**
   * Reads a file and gives it its ID: from the app's name for it and its content, so that a broken upload finds its
   * beginning again, and no key ever encrypts two different contents.
   */
  async readFile(name: string, content: Blob): Promise<FileToSeal> {
    const hasher = await createSHA256();
    const prints: string[] = [];
    for (let at = 0; at < content.size || at === 0; at += chunkBytes) {
      const piece = await bytesOf(content.slice(at, at + chunkBytes));
      hasher.update(piece);
      prints.push(await printOf(piece));
    }
    const nameHash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(name)));
    const hash = hasher.digest('binary') as Bytes;
    const id = await this.#name(Uint8Array.of(3), uint32(this.generation), nameHash, hash);
    return { id, content, prints };
  }

  /** The file as it leaves the device, piece by piece. The same every time. */
  async *sealFile({ id, content, prints }: FileToSeal): AsyncGenerator<Bytes> {
    const count = prints.length;
    const secret = await this.#derive(this.generation, `blob/${toHex(id)}`, 'AES-GCM');
    for (let n = 0; n < count; n++) {
      const piece = await bytesOf(content.slice(n * chunkBytes, (n + 1) * chunkBytes));
      // It may have changed on the disk since it got its ID. Then the same nonce would encrypt something else.
      if ((await printOf(piece)) !== prints[n]) {
        throw new VaultError('unreadable', 'The file has changed while it was read. Try again.');
      }
      const params = this.#chunk(id, n, n === count - 1);
      const sealed = await crypto.subtle.encrypt(params, secret, piece);
      const header = n === 0 ? uint32(this.generation) : new Uint8Array();
      yield joined(header, new Uint8Array(sealed));
    }
  }

  /** One piece of a file. `header` is the file's first 4 bytes, `size` its whole encrypted length. */
  async openChunk(
    id: Bytes,
    header: Bytes,
    n: number,
    size: number,
    sealed: Bytes,
  ): Promise<Bytes> {
    try {
      const secret = await this.#derive(readUint32(header), `blob/${toHex(id)}`, 'AES-GCM');
      const last = n === chunkCount(size) - 1;
      return new Uint8Array(await crypto.subtle.decrypt(this.#chunk(id, n, last), secret, sealed));
    } catch {
      throw unreadable();
    }
  }

  // The STREAM construction (Hoang, Reyhanitabar, Rogaway and Vizár, 2015): the nonce counts the pieces and marks the
  // last one, so none can be left out, moved or cut off. It repeats for no key, as each content has its own.
  #chunk(id: Bytes, n: number, last: boolean): AesGcmParams {
    return {
      name: 'AES-GCM',
      iv: joined(new Uint8Array(7), uint32(n), Uint8Array.of(last ? 1 : 0)),
      additionalData: joined(utf8(format), this.vaultId, id),
    };
  }

  async marker(): Promise<Bytes> {
    const head = joined(this.vaultId, uint32(this.generation));
    return joined(head, await this.#prove(this.generation, head));
  }

  /** What a marker says about this vault: whether it is another one's, and whether the key is still the present one. */
  async readMarker(marker: Bytes): Promise<'same' | 'other_vault' | 'key_changed' | 'outdated'> {
    if (marker.length !== markerBytes || !equal(marker.slice(0, 16), this.vaultId)) {
      return 'other_vault';
    }
    const generation = readUint32(marker, 16);
    // Its proof cannot be checked without the new key. A backend that lies here only keeps the app from working, which
    // it could do anyway.
    if (generation > this.generation) return 'key_changed';
    const proof = generation > 0 && (await this.#prove(generation, marker.slice(0, 20)));
    if (!proof || !equal(proof, marker.slice(20))) return 'other_vault';
    return generation === this.generation ? 'same' : 'outdated';
  }

  async #prove(generation: number, head: Bytes): Promise<Bytes> {
    const key = await this.#derive(generation, 'marker', 'HMAC');
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, head));
  }
}

const unreadable = () =>
  new VaultError('unreadable', 'This cannot be opened with the key on this device.');

const printOf = async (piece: Bytes) =>
  toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', piece)));

const bytesOf = async (blob: Blob): Promise<Bytes> => new Uint8Array(await blob.arrayBuffer());

/** The encrypted length of a file. */
export const sealedSize = (size: number): number =>
  blobHeaderBytes + size + tagBytes * Math.max(1, Math.ceil(size / chunkBytes));

/** How many pieces an encrypted file of this length has. */
export const chunkCount = (sealed: number): number =>
  Math.max(1, Math.ceil((sealed - blobHeaderBytes) / (chunkBytes + tagBytes)));

/** The length of the content in an encrypted file of this length. */
export const contentSize = (sealed: number): number =>
  sealed - blobHeaderBytes - tagBytes * chunkCount(sealed);

/** Where a piece lies in the encrypted file; `end` is exclusive and may lie beyond the file. */
export const chunkPlace = (n: number): { start: number; end: number } => {
  const start = blobHeaderBytes + n * (chunkBytes + tagBytes);
  return { start, end: start + chunkBytes + tagBytes };
};

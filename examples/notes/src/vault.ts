// SPDX-License-Identifier: Apache-2.0

// The reference encryption format, appendix A of docs/hestia-v1-design.md. Its byte layout is a PROPOSAL that awaits
// review: don't rely on it yet. It is written down in the README, with examples in test-vectors.json.
import { padPlaintext, unpadPlaintext } from './padding.ts';

type Bytes = Uint8Array<ArrayBuffer>;

const format = 'hestia-ref-v1';
const nonceBytes = 12;
/** Appendix A: anything larger becomes a blob, which Hestia does not have yet. */
const largestValue = 1_048_576;

/** Why a value was not sealed or a body not opened. */
export class VaultError extends Error {
  override readonly name = 'VaultError';
  readonly code: 'too_large' | 'unreadable';

  constructor(code: VaultError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/** The names a record has on the server, 16 bytes each. */
export interface Ref {
  readonly collection: Bytes;
  readonly id: Bytes;
}

export interface Vault {
  ref(collection: string, key: string): Promise<Ref>;
  /** Encrypts `value`, anything JSON can hold. Every new content needs a new `rev`. */
  seal(collection: string, key: string, rev: number, value: unknown): Promise<Bytes>;
  /** Throws `unreadable` unless this vault sealed `body` for just this record and revision. */
  open(collection: string, key: string, rev: number, body: Bytes): Promise<unknown>;
}

export function createVault(): { id: Bytes; key: Bytes } {
  return {
    id: crypto.getRandomValues(new Uint8Array(16)),
    key: crypto.getRandomValues(new Uint8Array(32)),
  };
}

/** The vault key as the browser can keep it: usable, but no script can read its bytes. */
export function importVaultKey(key: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveKey']);
}

export function openVault(vault: { id: Bytes; key: Bytes | CryptoKey }): Vault {
  const { id: vaultId, key: secret } = vault;

  const derive = async (info: string, use: HmacKeyGenParams | AesKeyGenParams, uses: KeyUsage[]) =>
    crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: vaultId, info: utf8(`${format}/${info}`) },
      secret instanceof Uint8Array ? await importVaultKey(secret) : secret,
      use,
      false,
      uses,
    );
  const collectionKey = (collection: string) =>
    derive(`collection/${collection}`, { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);

  const ref = async (collection: string, key: string): Promise<Ref> => {
    // The length has to be named: WebCrypto would take 512 bits for HMAC.
    const ids = await derive('ids', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']);
    const hmac = async (...parts: Uint8Array[]) =>
      new Uint8Array(await crypto.subtle.sign('HMAC', ids, joined(...parts))).slice(0, 16);
    const collectionId = await hmac(Uint8Array.of(1), utf8(collection));
    return {
      collection: collectionId,
      id: await hmac(Uint8Array.of(2), collectionId, utf8(key)),
    };
  };

  /** What the ciphertext is bound to, so that the server cannot pass it off as another record or revision. */
  const boundData = async (collection: string, key: string, rev: number) => {
    if (!Number.isSafeInteger(rev) || rev < 1) throw new RangeError('Not a revision.');
    const revision = new Uint8Array(8);
    new DataView(revision.buffer).setBigUint64(0, BigInt(rev));
    const { collection: collectionId, id } = await ref(collection, key);
    return joined(utf8(format), vaultId, collectionId, id, revision);
  };

  return {
    ref,

    async seal(collection, key, rev, value) {
      const json: string | undefined = JSON.stringify(value);
      if (json === undefined) throw new TypeError('JSON cannot hold this value.');
      const content = utf8(json);
      if (content.length > largestValue) {
        throw new VaultError('too_large', 'This is too long: a record can hold at most 1 MiB.');
      }
      const nonce = crypto.getRandomValues(new Uint8Array(nonceBytes));
      const additionalData = await boundData(collection, key, rev);
      const sealed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce, additionalData },
        await collectionKey(collection),
        padPlaintext(content),
      );
      return joined(nonce, new Uint8Array(sealed));
    },

    async open(collection, key, rev, body) {
      const additionalData = await boundData(collection, key, rev);
      const secretKey = await collectionKey(collection);
      try {
        const opened = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: body.slice(0, nonceBytes), additionalData },
          secretKey,
          body.slice(nonceBytes),
        );
        const content = unpadPlaintext(new Uint8Array(opened));
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
      } catch {
        // One reason for all, without the cause: a message of JSON.parse would quote the content.
        throw new VaultError('unreadable', 'This record cannot be opened with the key kept here.');
      }
    },
  };
}

const utf8 = (text: string) => new TextEncoder().encode(text);

function joined(...parts: Uint8Array[]): Bytes {
  const all = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

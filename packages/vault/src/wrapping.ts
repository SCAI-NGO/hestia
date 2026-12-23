// SPDX-License-Identifier: Apache-2.0

// The vault's keys on their way: to the device's store, to the envelope of the recovery key, to a new device. WebCrypto
// wraps and unwraps them by itself, so that no script ever holds their bytes.
import { type Bytes, joined, random, uint32, utf8 } from './bytes.ts';

const format = 'hestia-key-v1';
const nonceBytes = 12;
/** A key of 32 bytes and the tag of AES-GCM. */
const wrappedBytes = 48;
const pieceBytes = nonceBytes + wrappedBytes;

export type Purpose = 'device' | 'recovery' | 'device-code';

const wrapping: KeyUsage[] = ['wrapKey', 'unwrapKey'];

const bound = (iv: Bytes, purpose: string, ...parts: Uint8Array[]): AesGcmParams => ({
  name: 'AES-GCM',
  iv,
  additionalData: joined(utf8(`${format}/${purpose}`), ...parts),
});

/** A key that can only wrap, from a secret with 256 random bits. */
export async function wrappingKey(secret: Bytes, purpose: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8(`${format}/${purpose}`) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    wrapping,
  );
}

/** A new key that can be wrapped, `uses` apart from that. */
export const newKey = (uses: KeyUsage[]): Promise<CryptoKey> =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, uses);

export async function wrapOne(
  key: CryptoKey,
  by: CryptoKey,
  purpose: string,
  ...boundTo: Uint8Array[]
): Promise<Bytes> {
  const iv = random(nonceBytes);
  const wrapped = await crypto.subtle.wrapKey('raw', key, by, bound(iv, purpose, ...boundTo));
  return joined(iv, new Uint8Array(wrapped));
}

/** Throws if `by` is the wrong key or anything was changed. `carry` makes a key that can be wrapped again. */
export async function unwrapOne(
  wrapped: Bytes,
  by: CryptoKey,
  as: 'use' | 'carry' | 'lock',
  purpose: string,
  ...boundTo: Uint8Array[]
): Promise<CryptoKey> {
  const params = bound(wrapped.slice(0, nonceBytes), purpose, ...boundTo);
  const [algorithm, extractable, uses] = {
    use: ['HKDF', false, ['deriveKey']],
    // WebCrypto lets no HKDF key out again, so on its way it calls itself one for AES.
    carry: ['AES-GCM', true, ['encrypt']],
    lock: ['AES-GCM', true, wrapping],
  }[as] as [string, boolean, KeyUsage[]];
  const body = wrapped.slice(nonceBytes);
  return crypto.subtle.unwrapKey('raw', body, by, params, algorithm, extractable, uses);
}

/** All keys of a vault in one package: the vault's ID, then each key wrapped by itself. */
export async function wrapKeys(
  vaultId: Bytes,
  keys: readonly CryptoKey[],
  by: CryptoKey,
  purpose: Purpose,
): Promise<Bytes> {
  // Their number is bound as well, or the newest could be cut off unnoticed.
  const count = uint32(keys.length);
  const pieces = keys.map((key, n) => wrapOne(key, by, purpose, vaultId, count, uint32(n + 1)));
  return joined(vaultId, ...(await Promise.all(pieces)));
}

export async function unwrapKeys(
  wrapped: Bytes,
  by: CryptoKey,
  purpose: Purpose,
  as: 'use' | 'carry',
): Promise<{ vaultId: Bytes; keys: CryptoKey[] }> {
  const count = keysIn(wrapped);
  if (!Number.isInteger(count) || count < 1) throw new Error('This is no package of keys.');
  const vaultId = wrapped.slice(0, 16);
  const keys = Array.from({ length: count }, (_, n) => {
    const piece = wrapped.slice(16 + n * pieceBytes, 16 + (n + 1) * pieceBytes);
    return unwrapOne(piece, by, as, purpose, vaultId, uint32(count), uint32(n + 1));
  });
  return { vaultId, keys: await Promise.all(keys) };
}

/** How many keys a package holds. */
export const keysIn = (wrapped: Bytes): number => (wrapped.length - 16) / pieceBytes;

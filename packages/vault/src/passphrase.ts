// SPDX-License-Identifier: Apache-2.0
import { argon2id } from 'hash-wasm';
import { type Bytes, utf8 } from './bytes.ts';
import { VaultError } from './errors.ts';

export interface Stretching {
  readonly salt: Bytes;
  /** In KiB. */
  readonly memory: number;
  readonly passes: number;
}

/** The second recommendation of RFC 9106, for devices with little memory, with one lane: WebAssembly has no threads. */
export const stretching = { memory: 64 * 1024, passes: 3 };

export const shortestPassphrase = 12;

/** The same from every keyboard: accents composed, and every kind of space a plain one (as OpaqueString, RFC 8265). */
const normalised = (passphrase: string) => passphrase.replace(/\p{Zs}/gu, ' ').normalize('NFC');

/** Length is all a program can judge. An app should suggest several random words. */
export function checkStrength(passphrase: string): void {
  if ([...normalised(passphrase).trim()].length < shortestPassphrase) {
    throw new VaultError(
      'weak_passphrase',
      `The passphrase needs at least ${shortestPassphrase} characters.`,
    );
  }
}

/** A key from the passphrase, for AES-GCM. It takes a moment on purpose: each guess takes as long. */
export async function stretch(
  passphrase: string,
  { salt, memory, passes }: Stretching,
): Promise<CryptoKey> {
  const bytes = (await argon2id({
    password: utf8(normalised(passphrase)),
    salt,
    parallelism: 1,
    iterations: passes,
    memorySize: memory,
    hashLength: 32,
    outputType: 'binary',
  })) as Bytes;
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
    'wrapKey',
    'unwrapKey',
  ]);
  bytes.fill(0);
  return key;
}

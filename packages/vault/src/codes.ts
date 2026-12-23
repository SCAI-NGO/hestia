// SPDX-License-Identifier: Apache-2.0

// The two secrets a person carries by hand: the recovery key on paper, the device code in a QR code. The recovery key's
// spelling is ported from Chatsundere, packages/crypto/src/encoding/recovery-key.ts at commit 0fab153, where it is
// LGPL-3.0-or-later OR Apache-2.0.
import { type Bytes, fromBase64url, toBase64url } from './bytes.ts';
import { VaultError } from './errors.ts';

/** Crockford's base32: no letters that look like digits. */
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const checksumAlphabet = `${alphabet}*~$=U`;
const lookalikes: Record<string, string> = { O: '0', I: '1', L: '1' };

/** 32 bytes as 53 characters in groups of four, the last one a checksum. */
export function writeRecoveryKey(secret: Bytes): string {
  const bits = Array.from(secret, (byte) => byte.toString(2).padStart(8, '0')).join('');
  let text = '';
  for (let at = 0; at < bits.length; at += 5) {
    text += alphabet[Number.parseInt(bits.slice(at, at + 5).padEnd(5, '0'), 2)];
  }
  text += checksumAlphabet[checksum(secret)];
  return text.match(/.{1,4}/g)?.join('-') ?? '';
}

/** Takes small letters, other separators and lookalikes. Throws `bad_code` if a character is wrong or missing. */
export function readRecoveryKey(text: string): Bytes {
  const characters = [...text.toUpperCase().replace(/[\s-]+/g, '')].map((c) => lookalikes[c] ?? c);
  const digits = characters.slice(0, 52).map((c) => alphabet.indexOf(c));
  if (characters.length !== 53 || digits.includes(-1)) throw mistyped();
  const bits = digits.map((digit) => digit.toString(2).padStart(5, '0')).join('');
  const secret = Uint8Array.from({ length: 32 }, (_, i) =>
    Number.parseInt(bits.slice(i * 8, i * 8 + 8), 2),
  );
  if (checksumAlphabet[checksum(secret)] !== characters[52]) throw mistyped();
  return secret;
}

const mistyped = () =>
  new VaultError('bad_code', 'This is not a recovery key. Look for a character that is wrong.');

const checksum = (bytes: Uint8Array) => bytes.reduce((rest, byte) => (rest * 256 + byte) % 37, 0);

const codeStart = 'hestia-device:1:';

/** `address` is the backend's, so that a new device can find it. */
export const writeDeviceCode = (secret: Bytes, address: string): string =>
  `${codeStart}${toBase64url(secret)}:${address}`;

export function readDeviceCode(code: string): { secret: Bytes; address: string } {
  const [, secret, address] = /^hestia-device:1:([\w-]{43}):(\S+)$/.exec(code.trim()) ?? [];
  if (secret === undefined || address === undefined) {
    throw new VaultError('bad_code', 'This is not a device code.');
  }
  return { secret: fromBase64url(secret), address };
}

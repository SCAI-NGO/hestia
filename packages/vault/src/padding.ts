// SPDX-License-Identifier: Apache-2.0

// Ported from Chatsundere, packages/crypto/src/sync-envelope/padding.ts at commit 0fab153, where it is
// LGPL-3.0-or-later OR Apache-2.0. Without the unpadded mode: here the padding is always on.

const smallestStep = 1024;
/** Up to here the steps double, 1 MiB. */
const doublingUpTo = 1_048_576;
const stepAbove = 262_144;

function paddedLength(length: number): number {
  if (length > doublingUpTo) return Math.ceil(length / stepAbove) * stepAbove;
  let step = smallestStep;
  while (step < length) step *= 2;
  return step;
}

/** The length of `content` as 4 bytes, little-endian, then `content`, then zeros up to the next step. */
export function padPlaintext(content: Uint8Array): Uint8Array<ArrayBuffer> {
  const padded = new Uint8Array(paddedLength(4 + content.length));
  new DataView(padded.buffer).setUint32(0, content.length, true);
  padded.set(content, 4);
  return padded;
}

/** The content of `padded`. Throws if its length is impossible. */
export function unpadPlaintext(padded: Uint8Array): Uint8Array {
  if (padded.length < 4) throw new Error('The padded text is too short.');
  const length = new DataView(padded.buffer, padded.byteOffset).getUint32(0, true);
  if (4 + length > padded.length) throw new Error('The padded text has an impossible length.');
  return padded.slice(4, 4 + length);
}

// SPDX-License-Identifier: Apache-2.0

// Ported from Chatsundere, packages/crypto/tests/sync-envelope/padding.test.ts at commit 0fab153, where it is
// LGPL-3.0-or-later OR Apache-2.0. Without the unpadded mode: here the padding is always on.
import { describe, expect, it } from 'bun:test';
import { padPlaintext, unpadPlaintext } from '../src/padding.ts';

const bytes = (n: number) => new Uint8Array(n).fill(1);

describe('padding', () => {
  it('unpad inverts pad', () => {
    for (const n of [0, 1, 1000, 5000]) {
      expect(unpadPlaintext(padPlaintext(bytes(n)))).toEqual(bytes(n));
    }
  });
  it('bucket edges: 1023/1024/1025 total bytes (incl. the 4-byte prefix)', () => {
    expect(padPlaintext(bytes(1019))).toHaveLength(1024);
    expect(padPlaintext(bytes(1020))).toHaveLength(1024);
    expect(padPlaintext(bytes(1021))).toHaveLength(2048);
  });
  it('caps at 1 MiB then steps by 256 KiB', () => {
    const oneMiB = 1_048_576;
    expect(padPlaintext(bytes(oneMiB - 4))).toHaveLength(oneMiB);
    expect(padPlaintext(bytes(oneMiB))).toHaveLength(oneMiB + 262_144);
  });
  it('rejects a corrupt length prefix, and what is too short for one', () => {
    const padded = padPlaintext(bytes(10));
    new DataView(padded.buffer).setUint32(0, 999_999, true);
    expect(() => unpadPlaintext(padded)).toThrow();
    expect(() => unpadPlaintext(bytes(3))).toThrow();
  });
});

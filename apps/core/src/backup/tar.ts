// SPDX-License-Identifier: AGPL-3.0-only

// A backup is one tar file, so that any tar can open it. Written and read here, piece by piece: it may be larger than
// the memory, and what is read must be nothing but plain files under names we know.

const block = 512;
/** The largest size its octal field holds; above, the number stands there in binary, as GNU tar writes it. */
const octalMost = 8 ** 11 - 1;

function header(name: string, size: number, seconds: number): Uint8Array {
  const bytes = Buffer.alloc(block);
  if (Buffer.byteLength(name) > 100) throw new Error('the name is too long for the archive');
  bytes.write(name, 0);
  bytes.write('0000600\0', 100);
  bytes.write('0000000\0', 108);
  bytes.write('0000000\0', 116);
  if (size <= octalMost) {
    bytes.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  } else {
    bytes[124] = 0x80;
    bytes.writeBigUInt64BE(BigInt(size), 128);
  }
  bytes.write(`${seconds.toString(8).padStart(11, '0')}\0`, 136);
  // The checksum is counted with spaces in its own place.
  bytes.write('        ', 148);
  bytes.write('0', 156);
  bytes.write('ustar\x0000', 257);
  const sum = bytes.reduce((total, byte) => total + byte, 0);
  bytes.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return bytes;
}

/** One file of an archive, in pieces. Throws if the content is not as long as it was said to be. */
export async function* entry(
  name: string,
  size: number,
  content: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  seconds: number,
): AsyncGenerator<Uint8Array> {
  yield header(name, size, seconds);
  let written = 0;
  for await (const piece of content) {
    written += piece.length;
    yield piece;
  }
  if (written !== size) throw new Error('a file changed while it was read');
  const rest = size % block;
  if (rest > 0) yield new Uint8Array(block - rest);
}

/** What stands behind the last file. */
export const ending = new Uint8Array(2 * block);

export class BadArchive extends Error {}

export interface Entry {
  readonly name: string;
  readonly size: number;
  /** To be read to its end before the next entry. */
  readonly content: AsyncIterable<Uint8Array>;
}

/** The files of an archive. Throws `BadArchive` for one that is cut off, damaged, or holds anything but plain files. */
export async function* entriesOf(source: AsyncIterable<Uint8Array>): AsyncGenerator<Entry> {
  const pieces = source[Symbol.asyncIterator]();
  let kept: Uint8Array = new Uint8Array();
  /** Up to `most` bytes, at least one. */
  const some = async (most: number): Promise<Uint8Array> => {
    while (kept.length === 0) {
      const { done, value } = await pieces.next();
      if (done) throw new BadArchive('The backup is cut off.');
      kept = value;
    }
    const part = kept.subarray(0, most);
    kept = kept.subarray(part.length);
    return part;
  };
  async function* exactly(size: number) {
    for (let left = size; left > 0; ) {
      const part = await some(left);
      left -= part.length;
      yield part;
    }
  }
  const whole = async (size: number) => {
    const parts: Uint8Array[] = [];
    for await (const part of exactly(size)) parts.push(part);
    return Buffer.concat(parts);
  };

  while (true) {
    const head = await whole(block);
    if (head.every((byte) => byte === 0)) return;
    const { name, size } = readHeader(head);
    yield { name, size, content: exactly(size) };
    await whole((block - (size % block)) % block);
  }
}

function readHeader(head: Buffer): { name: string; size: number } {
  const text = (from: number, length: number) =>
    head
      .toString('latin1', from, from + length)
      .replace(/\0.*$/s, '')
      .trim();
  const sum = head.reduce((total, byte, at) => total + (at >= 148 && at < 156 ? 0x20 : byte), 0);
  const isPlain = head[156] === 0 || head[156] === 0x30;
  const size =
    head[124] === 0x80 ? Number(head.readBigUInt64BE(128)) : Number.parseInt(text(124, 12), 8);
  if (sum !== Number.parseInt(text(148, 8), 8) || !Number.isSafeInteger(size) || size < 0) {
    throw new BadArchive('This is not a backup, or it is damaged.');
  }
  if (!isPlain) throw new BadArchive('The backup holds something other than files.');
  return { name: text(0, 100), size };
}

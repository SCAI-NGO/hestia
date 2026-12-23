// SPDX-License-Identifier: Apache-2.0

// The cases about IDs and sealing are ported from Chatsundere, packages/crypto/tests/sync-envelope/blind-index.test.ts
// and seal.test.ts at commit 0fab153, those about the recovery key from tests/encoding/recovery-key.test.ts, where they
// are LGPL-3.0-or-later OR Apache-2.0. Left out: what concerns Chatsundere's own collections.
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import {
  readDeviceCode,
  readRecoveryKey,
  writeDeviceCode,
  writeRecoveryKey,
} from '../src/codes.ts';
import {
  chunkBytes,
  chunkCount,
  chunkPlace,
  contentSize,
  Format,
  sealedSize,
} from '../src/format.ts';
import { padPlaintext } from '../src/padding.ts';
import { stretch } from '../src/passphrase.ts';
import { unwrapKeys, wrapKeys, wrappingKey } from '../src/wrapping.ts';
import vectors from '../test-vectors.json' with { type: 'json' };

type Bytes = Uint8Array<ArrayBuffer>;
const hex = (text: string): Bytes => new Uint8Array(Buffer.from(text, 'hex'));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const filled = (length: number, fill: number) => new Uint8Array(length).fill(fill);
const vault = async (id = filled(16, 3), ...keys: Bytes[]) =>
  new Format(
    id,
    await Promise.all(
      (keys.length ? keys : [filled(32, 7)]).map((key) =>
        crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveKey']),
      ),
    ),
  );
const note = { text: 'A synthetic note.' };
const unreadable = { code: 'unreadable' };
const MiB = 1_048_576;

afterEach(() => mock.restore());

describe('IDs', () => {
  test('are stable, and hide the names', async () => {
    const one = await (await vault()).ref('notes', 'note');
    expect(await (await vault()).ref('notes', 'note')).toEqual(one);
    expect([one.collection.length, one.id.length]).toEqual([16, 16]);
    for (const id of [one.collection, one.id]) {
      expect(new TextDecoder('latin1').decode(id)).not.toContain('note');
    }
  });

  test('differ by vault ID, vault key, collection and key', async () => {
    const one = await (await vault()).ref('notes', 'note');
    const others = [
      await (await vault(filled(16, 4))).ref('notes', 'note'),
      await (await vault(filled(16, 3), filled(32, 9))).ref('notes', 'note'),
      await (await vault()).ref('other', 'note'),
    ];
    for (const other of others) {
      expect(other.collection).not.toEqual(one.collection);
      expect(other.id).not.toEqual(one.id);
    }
    const sibling = await (await vault()).ref('notes', 'other');
    expect(sibling.collection).toEqual(one.collection);
    expect(sibling.id).not.toEqual(one.id);
    // A letter moved from the key to the collection.
    expect((await (await vault()).ref('note', 'snote')).id).not.toEqual(one.id);
  });
});

describe('a record', () => {
  const sealed = async (value: unknown = note, rev = 1) =>
    (await vault()).seal('notes', 'note', rev, { value });
  const open = async (
    body: Bytes,
    { collection = 'notes', key = 'note', rev = 1, deleted = false } = {},
    format?: Format,
  ) => {
    const { id } = await (await vault()).ref('notes', key);
    return (format ?? (await vault())).open(collection, id, rev, deleted, body);
  };

  test('what is sealed can be opened, and says its name', async () => {
    for (const value of [note, { text: '' }, { text: 'ä 🦊 \ud800' }, [1, null], 'text', null]) {
      expect(await open(await sealed(value))).toEqual({ key: 'note', value });
    }
  });

  test.each<[string, (body: Bytes) => Promise<unknown>]>([
    ['collection', (body) => open(body, { collection: 'other' })],
    ['key', (body) => open(body, { key: 'other' })],
    ['rev', (body) => open(body, { rev: 2 })],
    ['rev beyond 32 bits', (body) => open(body, { rev: 2 ** 32 + 1 })],
    ['kind', (body) => open(body, { deleted: true })],
    ['vault', async (body) => open(body, {}, await vault(filled(16, 4)))],
    ['vault key', async (body) => open(body, {}, await vault(filled(16, 3), filled(32, 9)))],
  ])('does not open under another %s', async (_, attempt) =>
    expect(attempt(await sealed())).rejects.toMatchObject(unreadable),
  );

  test('one changed byte and it does not open', async () => {
    const body = await sealed();
    // In the number of the key, in the nonce, at the start and the end of the ciphertext, in the tag.
    for (const at of [0, 3, 4, 15, 16, body.length - 17, body.length - 1]) {
      const changed = body.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      await expect(open(changed)).rejects.toMatchObject(unreadable);
    }
    for (const length of [0, 3, 4, 15, 16, 32, body.length - 1]) {
      await expect(open(body.slice(0, length))).rejects.toMatchObject(unreadable);
    }
  });

  test('sealing twice gives different bytes', async () => {
    const [one, two] = [await sealed(), await sealed()];
    expect(one.slice(4, 16)).not.toEqual(two.slice(4, 16));
    expect(one.slice(16)).not.toEqual(two.slice(16));
  });

  test('a short and a 900-character note have the same length, a deletion as well', async () => {
    const lengths = [
      (await sealed({ text: 'a' })).length,
      (await sealed({ text: 'a'.repeat(900) })).length,
      (await (await vault()).seal('notes', 'note', 1, { deleted: true })).length,
    ];
    expect(lengths).toEqual(Array(3).fill(4 + 12 + 1024 + 16));
  });

  test('over 1 MiB is refused with a reason', async () => {
    // ["note","…"]
    const largest = 'a'.repeat(MiB - 11);
    expect(await open(await sealed(largest))).toMatchObject({ value: largest });
    for (const more of [`${largest}a`, 'ä'.repeat(MiB / 2)]) {
      await expect(sealed(more)).rejects.toMatchObject({
        code: 'too_large',
        message: expect.stringContaining('1 MiB'),
      });
    }
  });

  test('a revision that is no positive whole number, and what is not JSON, is refused', async () => {
    for (const rev of [0, -1, 1.5, 2 ** 53, Number.NaN]) {
      await expect(sealed(note, rev)).rejects.toThrow(RangeError);
    }
    for (const value of [undefined, () => {}, Symbol()]) {
      await expect((await vault()).seal('n', 'n', 1, { value })).rejects.toThrow(TypeError);
    }
  });

  test('a deletion can only have been written by someone with the key', async () => {
    const body = await (await vault()).seal('notes', 'note', 2, { deleted: true });
    expect(await open(body, { rev: 2, deleted: true })).toEqual({ key: 'note', deleted: true });
    for (const wrong of [
      { rev: 3, deleted: true },
      { rev: 2, deleted: false },
    ]) {
      await expect(open(body, wrong)).rejects.toMatchObject(unreadable);
    }
    await expect(open(new Uint8Array(), { deleted: true })).rejects.toMatchObject(unreadable);
  });
});

test('what stays on the device opens under its name only, at any size', async () => {
  const format = await vault();
  for (const value of [{ draft: 'ä 🦊' }, 'a'.repeat(3 * MiB), null]) {
    const sealed = await format.sealLocal('draft', value);
    expect(await (await vault()).openLocal('draft', sealed)).toEqual(value);
    await expect(format.openLocal('other', sealed)).rejects.toMatchObject(unreadable);
    sealed[20] = (sealed[20] ?? 0) ^ 1;
    await expect(format.openLocal('draft', sealed)).rejects.toMatchObject(unreadable);
  }
  await expect(format.sealLocal('draft', undefined)).rejects.toThrow(TypeError);
});

describe('a file', () => {
  const big = new Uint8Array(chunkBytes + 1000).map((_, i) => (i * 31) >> 3);
  const read = async (format: Format, id: Bytes, sealed: Bytes) => {
    const parts: Bytes[] = [];
    for (let n = 0; n < chunkCount(sealed.length); n++) {
      const { start, end } = chunkPlace(n);
      const piece = sealed.slice(start, end);
      parts.push(await format.openChunk(id, sealed.slice(0, 4), n, sealed.length, piece));
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
  const seal = async (format: Format, content: Uint8Array<ArrayBuffer>) => {
    const file = await format.readFile('a', new Blob([content]));
    const pieces = await Array.fromAsync(format.sealFile(file));
    return new Uint8Array(await new Blob(pieces).arrayBuffer());
  };

  test.each([0, 1, chunkBytes - 1, chunkBytes, chunkBytes + 1, 2 * chunkBytes])(
    'of %d bytes comes back, and its size is known beforehand',
    async (length) => {
      const format = await vault();
      const content = new Uint8Array(length).fill(5);
      const { id } = await format.readFile('a', new Blob([content]));
      const sealed = await seal(format, content);
      expect(sealed.length).toBe(sealedSize(length));
      expect(contentSize(sealed.length)).toBe(length);
      expect((await read(format, id, sealed)).length).toBe(length);
    },
  );

  test('is encrypted the same every time, or an upload could not go on', async () => {
    const format = await vault();
    const { id } = await format.readFile('a', new Blob([big]));
    expect((await format.readFile('a', new Blob([big.slice()]))).id).toEqual(id);
    expect(toHex(await seal(format, big))).toBe(toHex(await seal(await vault(), big)));
    expect((await read(format, id, await seal(format, big))).every((b, i) => b === big[i])).toBe(
      true,
    );
  });

  test('that has changed since it was read is not encrypted: its nonces are used up', async () => {
    const format = await vault();
    const file = await format.readFile('a', new Blob([big]));
    const other = big.slice();
    other[big.length - 1] = 9;
    const sealing = format.sealFile({ ...file, content: new Blob([other]) });
    // The piece that is still the same goes; the changed one doesn't.
    expect((await sealing.next()).done).toBe(false);
    await expect(sealing.next()).rejects.toMatchObject(unreadable);
  });

  test('has an ID of its own for each name, content and key', async () => {
    const format = await vault();
    const changed = await vault(filled(16, 3), filled(32, 7), filled(32, 8));
    const ids = [
      (await format.readFile('a', new Blob(['x']))).id,
      (await format.readFile('b', new Blob(['x']))).id,
      (await format.readFile('a', new Blob(['y']))).id,
      (await changed.readFile('a', new Blob(['x']))).id,
    ];
    expect(new Set(ids.map(toHex)).size).toBe(4);
  });

  test('cut off, turned round, mixed up or changed it does not open', async () => {
    const format = await vault();
    const { id } = await format.readFile('a', new Blob([big]));
    const sealed = await seal(format, big);
    const { start, end } = chunkPlace(1);
    const [first, second] = [sealed.slice(4, start), sealed.slice(start, end)];
    const header = sealed.slice(0, 4);
    const attempts = [
      // The first piece alone, as if it were the whole file.
      format.openChunk(id, header, 0, start, first),
      format.openChunk(id, header, 1, sealed.length, first),
      format.openChunk(id, header, 0, sealed.length, second),
      format.openChunk(filled(16, 1), header, 0, sealed.length, first),
      format.openChunk(id, hex('00000002'), 0, sealed.length, first),
      format.openChunk(id, header, 0, sealed.length, first.fill(0, 100, 101)),
    ];
    for (const outcome of await Promise.allSettled(attempts)) {
      expect(outcome).toMatchObject({ status: 'rejected', reason: unreadable });
    }
  });
});

test('what was written before the key changed stays readable, and IDs stay', async () => {
  const [old, changed] = [await vault(), await vault(filled(16, 3), filled(32, 7), filled(32, 8))];
  const { id } = await old.ref('notes', 'note');
  expect((await changed.ref('notes', 'note')).id).toEqual(id);
  const before = await old.seal('notes', 'note', 1, { value: note });
  expect(await changed.open('notes', id, 1, false, before)).toMatchObject({ value: note });
  const after = await changed.seal('notes', 'note', 2, { value: note });
  await expect(old.open('notes', id, 2, false, after)).rejects.toMatchObject(unreadable);
});

test('a marker tells whose data it is and which key is the present one', async () => {
  const [old, changed] = [await vault(), await vault(filled(16, 3), filled(32, 7), filled(32, 8))];
  expect(await old.readMarker(await old.marker())).toBe('same');
  expect(await old.readMarker(await changed.marker())).toBe('key_changed');
  expect(await changed.readMarker(await old.marker())).toBe('outdated');
  expect(await old.readMarker(await (await vault(filled(16, 4))).marker())).toBe('other_vault');
  const foreignKey = await vault(filled(16, 3), filled(32, 9));
  expect(await old.readMarker(await foreignKey.marker())).toBe('other_vault');
  expect(await old.readMarker(new Uint8Array())).toBe('other_vault');
});

describe('the recovery key as text', () => {
  const secret = Uint8Array.from({ length: 32 }, (_, i) => (i * 31 + 7) & 0xff);
  const text = writeRecoveryKey(secret);

  test('goes there and back, also in small letters, with spaces and lookalikes', () => {
    expect(text).toMatch(/^([0-9A-Z]{4}-){13}[0-9A-Z*~$=]$/);
    const typed = text.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l');
    for (const spelling of [text, typed, text.replaceAll('-', '')]) {
      expect(readRecoveryKey(spelling)).toEqual(secret);
    }
  });

  test('one wrong, missing or additional character is noticed', () => {
    const wrong = (at: number) =>
      text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
    for (const bad of [
      wrong(0),
      wrong(25),
      wrong(55),
      wrong(65),
      text.slice(0, -1),
      `${text}A`,
      '',
    ]) {
      expect(() => readRecoveryKey(bad)).toThrow(expect.objectContaining({ code: 'bad_code' }));
    }
    expect(() => readRecoveryKey(text.replace(/^./, 'U'))).toThrow();
  });
});

test('a device code names the backend', () => {
  const code = writeDeviceCode(filled(32, 1), 'https://hestia.example');
  expect(readDeviceCode(` ${code}\n`)).toEqual({
    secret: filled(32, 1),
    address: 'https://hestia.example',
  });
});

describe('the published vectors hold', () => {
  const nonces = (...values: string[]) =>
    spyOn(crypto, 'getRandomValues').mockImplementation((<T>(bytes: T) => {
      (bytes as Uint8Array).set(hex(values.shift() ?? ''));
      return bytes;
    }) as typeof crypto.getRandomValues);
  const published = () => vault(hex(vectors.vault.id), ...vectors.vault.keys.map(hex));
  const upTo = (generation: number) =>
    vault(hex(vectors.vault.id), ...vectors.vault.keys.slice(0, generation).map(hex));

  test('IDs', async () => {
    const format = await published();
    for (const { collection, key, collectionId, recordId } of vectors.ids) {
      const ref = await format.ref(collection, key);
      expect([toHex(ref.collection), toHex(ref.id)]).toEqual([collectionId, recordId]);
    }
    expect(vectors.ids.length).toBeGreaterThan(2);
  });

  test('padding', () => {
    for (const { contentBytes, paddedBytes } of vectors.padding.lengths) {
      expect(padPlaintext(new Uint8Array(contentBytes))).toHaveLength(paddedBytes);
    }
    const { content, startsWith } = vectors.padding.example;
    const padded = padPlaintext(hex(content));
    expect(toHex(padded).startsWith(startsWith)).toBe(true);
    expect(padded.slice(startsWith.length / 2).every((byte) => byte === 0)).toBe(true);
  });

  test('records', async () => {
    for (const {
      generation,
      collection,
      key,
      rev,
      deleted,
      value,
      nonce,
      body,
    } of vectors.records) {
      nonces(nonce);
      const content = deleted ? ({ deleted: true } as const) : { value: JSON.parse(value ?? '') };
      const format = await upTo(generation);
      expect(toHex(await format.seal(collection, key, rev, content))).toBe(body);
      const { id } = await format.ref(collection, key);
      const opened = await (await published()).open(collection, id, rev, deleted, hex(body));
      expect(opened).toEqual({ key, ...content });
    }
    expect(vectors.records.length).toBeGreaterThan(3);
  });

  test('files', async () => {
    for (const { generation, name, content, repeat, id, sha256, startsWith } of vectors.files) {
      const format = await upTo(generation);
      const blob = new Blob(Array(repeat).fill(hex(content)));
      const file = await format.readFile(name, blob);
      expect(toHex(file.id)).toBe(id);
      const sealed = Buffer.concat(await Array.fromAsync(format.sealFile(file)));
      expect(toHex(sealed).startsWith(startsWith)).toBe(true);
      expect(new Bun.CryptoHasher('sha256').update(sealed).digest('hex')).toBe(sha256);
    }
  });

  test('what stays on the device', async () => {
    for (const { generation, name, value, nonce, body } of vectors.local) {
      nonces(nonce);
      const format = await upTo(generation);
      expect(toHex(await format.sealLocal(name, JSON.parse(value)))).toBe(body);
      expect(await (await published()).openLocal(name, hex(body))).toEqual(JSON.parse(value));
    }
  });

  test('markers', async () => {
    for (const { generation, marker } of vectors.markers) {
      expect(toHex(await (await upTo(generation)).marker())).toBe(marker);
    }
  });

  test('the envelopes of the recovery key and of a device code', async () => {
    for (const { purpose, secret, text, body } of vectors.envelopes) {
      if (purpose !== 'recovery' && purpose !== 'device-code') throw new Error(purpose);
      expect(
        toHex(purpose === 'recovery' ? readRecoveryKey(text) : readDeviceCode(text).secret),
      ).toBe(secret);
      const by = await wrappingKey(hex(secret), purpose);
      const { vaultId, keys } = await unwrapKeys(hex(body), by, purpose, 'carry');
      expect(toHex(vaultId)).toBe(vectors.vault.id);
      const raw = await Promise.all(keys.map((key) => crypto.subtle.exportKey('raw', key)));
      expect(raw.map((key) => toHex(new Uint8Array(key)))).toEqual(vectors.vault.keys);
      const copy = hex(body);
      const count = keys.length;
      nonces(
        ...Array.from({ length: count }, (_, n) => toHex(copy.slice(16 + n * 60, 28 + n * 60))),
      );
      expect(toHex(await wrapKeys(vaultId, keys, by, purpose))).toBe(body);
    }
  });

  test('stretching a passphrase', async () => {
    const { passphrase, salt, memory, passes, nonce, wrapped, key } = vectors.passphrase;
    const by = await stretch(passphrase, { salt: hex(salt), memory, passes });
    const opened = await crypto.subtle.unwrapKey(
      'raw',
      hex(wrapped),
      by,
      { name: 'AES-GCM', iv: hex(nonce) },
      'AES-GCM',
      true,
      ['encrypt'],
    );
    expect(toHex(new Uint8Array(await crypto.subtle.exportKey('raw', opened)))).toBe(key);
  });
});

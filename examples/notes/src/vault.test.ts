// SPDX-License-Identifier: Apache-2.0

// The cases about IDs and sealing are ported from Chatsundere, packages/crypto/tests/sync-envelope/blind-index.test.ts
// and seal.test.ts at commit 0fab153, where they are LGPL-3.0-or-later OR Apache-2.0. Left out: what concerns
// Chatsundere's own collections and bytes nested in a value.
import { afterEach, describe, expect, test, vi } from 'vitest';
import vectors from '../test-vectors.json' with { type: 'json' };
import { padPlaintext } from './padding.ts';
import { createVault, importVaultKey, openVault, type Vault } from './vault.ts';

const synthetic = { id: new Uint8Array(16).fill(3), key: new Uint8Array(32).fill(7) };
const vault = openVault(synthetic);
const note = { text: 'A synthetic note.' };
const mebibyte = 1_048_576;

afterEach(() => vi.restoreAllMocks());

test('a new vault has a random ID of 16 bytes and a random key of 32', () => {
  const [one, two] = [createVault(), createVault()];
  expect([one.id.length, one.key.length]).toEqual([16, 32]);
  expect(one.id).not.toEqual(two.id);
  expect(one.key).not.toEqual(two.key);
});

describe('IDs', () => {
  test('IDs are stable, and hide the names', async () => {
    const one = await vault.ref('notes', 'note');
    expect(await openVault(synthetic).ref('notes', 'note')).toEqual(one);
    expect([one.collection.length, one.id.length]).toEqual([16, 16]);
    for (const id of [one.collection, one.id]) {
      expect(new TextDecoder('latin1').decode(id)).not.toContain('note');
    }
  });

  test('they differ by vault ID, vault key, collection and key', async () => {
    const one = await vault.ref('notes', 'note');
    const others = [
      await openVault({ ...synthetic, id: new Uint8Array(16).fill(4) }).ref('notes', 'note'),
      await openVault({ ...synthetic, key: new Uint8Array(32).fill(9) }).ref('notes', 'note'),
      await vault.ref('other', 'note'),
    ];
    for (const other of others) {
      expect(other.collection).not.toEqual(one.collection);
      expect(other.id).not.toEqual(one.id);
    }
    const sibling = await vault.ref('notes', 'other');
    expect(sibling.collection).toEqual(one.collection);
    expect(sibling.id).not.toEqual(one.id);
  });

  test('a letter moved from the key to the collection gives other IDs', async () => {
    const one = await vault.ref('chat', 's123');
    expect((await vault.ref('chats', '123')).id).not.toEqual(one.id);
  });
});

describe('sealing', () => {
  test('what is sealed can be opened', async () => {
    for (const value of [note, { text: '' }, { text: 'ä 🦊 \ud800' }, [1, null], 'text', null]) {
      const body = await vault.seal('notes', 'note', 1, value);
      expect(await vault.open('notes', 'note', 1, body)).toEqual(value);
    }
  });

  test('a key that cannot be exported does the same work', async () => {
    const key = await importVaultKey(synthetic.key);
    expect(key.extractable).toBe(false);
    const kept = openVault({ id: synthetic.id, key });
    expect(await kept.ref('notes', 'note')).toEqual(await vault.ref('notes', 'note'));
    const body = await kept.seal('notes', 'note', 1, note);
    expect(await vault.open('notes', 'note', 1, body)).toEqual(note);
  });

  test.each<[string, (body: Uint8Array<ArrayBuffer>) => Promise<unknown>]>([
    ['collection', (body) => vault.open('other', 'note', 1, body)],
    ['key', (body) => vault.open('notes', 'other', 1, body)],
    ['rev', (body) => vault.open('notes', 'note', 2, body)],
    ['rev beyond 32 bits', (body) => vault.open('notes', 'note', 2 ** 32 + 1, body)],
    [
      'vault',
      (body) =>
        openVault({ ...synthetic, id: new Uint8Array(16).fill(4) }).open('notes', 'note', 1, body),
    ],
    [
      'vault key',
      (body) => openVault({ ...synthetic, key: createVault().key }).open('notes', 'note', 1, body),
    ],
  ])('a body does not open under another %s', async (_, open) => {
    const body = await vault.seal('notes', 'note', 1, note);
    await expect(open(body)).rejects.toMatchObject({ code: 'unreadable' });
  });

  test('one changed byte and it does not open', async () => {
    const body = await vault.seal('notes', 'note', 1, note);
    // In the nonce, at the start and the end of the ciphertext, in the tag.
    for (const at of [0, 11, 12, body.length - 17, body.length - 1]) {
      const changed = body.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      await expect(vault.open('notes', 'note', 1, changed)).rejects.toMatchObject({
        code: 'unreadable',
      });
    }
    for (const length of [0, 11, 12, 28, body.length - 1]) {
      await expect(vault.open('notes', 'note', 1, body.slice(0, length))).rejects.toMatchObject({
        code: 'unreadable',
      });
    }
  });

  test('sealing twice gives different bytes', async () => {
    const [one, two] = [
      await vault.seal('notes', 'note', 1, note),
      await vault.seal('notes', 'note', 1, note),
    ];
    expect(one.slice(0, 12)).not.toEqual(two.slice(0, 12));
    expect(one.slice(12)).not.toEqual(two.slice(12));
  });

  test('a one-character and a 900-character note have the same length', async () => {
    const short = await vault.seal('notes', 'note', 1, { text: 'a' });
    const long = await vault.seal('notes', 'note', 1, { text: 'a'.repeat(900) });
    expect(short.length).toBe(12 + 1024 + 16);
    expect(long.length).toBe(short.length);
  });

  test('over 1 MiB is refused with a reason', async () => {
    // The quotes count as well.
    const largest = 'a'.repeat(mebibyte - 2);
    const body = await vault.seal('notes', 'note', 1, largest);
    expect(await vault.open('notes', 'note', 1, body)).toBe(largest);
    await expect(vault.seal('notes', 'note', 1, `${largest}a`)).rejects.toMatchObject({
      code: 'too_large',
      message: expect.stringContaining('1 MiB'),
    });
    // Bytes count, not characters.
    await expect(vault.seal('notes', 'note', 1, 'ä'.repeat(mebibyte / 2))).rejects.toMatchObject({
      code: 'too_large',
    });
  });

  test('a revision that is no positive whole number, and what is not JSON, is refused', async () => {
    for (const rev of [0, -1, 1.5, 2 ** 53, Number.NaN]) {
      await expect(vault.seal('notes', 'note', rev, note)).rejects.toThrow(RangeError);
    }
    await expect(vault.seal('notes', 'note', 1, undefined)).rejects.toThrow(TypeError);
  });
});

describe('the published vectors hold', () => {
  const hex = (text: string) => Uint8Array.fromHex(text);
  const published: Vault = openVault({
    id: hex(vectors.vault.id),
    key: hex(vectors.vault.key),
  });

  test('IDs', async () => {
    for (const { collection, key, collectionId, recordId } of vectors.ids) {
      const ref = await published.ref(collection, key);
      expect([ref.collection.toHex(), ref.id.toHex()]).toEqual([collectionId, recordId]);
    }
    expect(vectors.ids.length).toBeGreaterThan(2);
  });

  test('padding', () => {
    for (const { contentBytes, paddedBytes } of vectors.padding.lengths) {
      expect(padPlaintext(new Uint8Array(contentBytes))).toHaveLength(paddedBytes);
    }
    const { content, startsWith } = vectors.padding.example;
    const padded = padPlaintext(hex(content));
    const start = hex(startsWith);
    expect(padded.slice(0, start.length)).toEqual(start);
    expect(padded.slice(start.length).every((byte) => byte === 0)).toBe(true);
  });

  test('sealing, with fixed nonces', async () => {
    for (const { collection, key, rev, nonce, json, body } of vectors.sealing) {
      vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
        (bytes as unknown as Uint8Array).set(hex(nonce));
        return bytes;
      });
      const sealed = await published.seal(collection, key, rev, JSON.parse(json));
      expect(sealed.toHex()).toBe(body);
      expect(await published.open(collection, key, rev, hex(body))).toEqual(JSON.parse(json));
    }
    expect(vectors.sealing.length).toBeGreaterThan(2);
  });
});

// SPDX-License-Identifier: Apache-2.0
import { beforeEach, describe, expect, test } from 'vitest';
import { NoteStore } from './note.ts';
import { FakeHestia, MemoryKeeper } from './testing.ts';
import { createVault, openVault } from './vault.ts';

const vault = openVault(createVault());
let hestia: FakeHestia;
/** Two browsers with the same vault: each remembers for itself what it has seen. */
let mine: NoteStore;
let theirs: NoteStore;
let keeper: MemoryKeeper;

beforeEach(() => {
  hestia = new FakeHestia();
  keeper = new MemoryKeeper();
  mine = new NoteStore(vault, keeper, hestia.records);
  theirs = new NoteStore(vault, new MemoryKeeper(), hestia.records);
});

test('a note goes there and back, and the server sees nothing of it', async () => {
  expect(await mine.load()).toEqual({ kind: 'none' });
  expect(await mine.save('A synthetic note.', 0)).toEqual({ kind: 'saved', rev: 1 });
  expect(await mine.load()).toEqual({ kind: 'note', rev: 1, text: 'A synthetic note.' });
  const [item] = hestia.written;
  expect(item).toMatchObject({ base: 0, rev: 1, deleted: false, envelope: 1 });
  expect(item?.collection).toMatch(/^[\w-]{22}$/);
  expect(item?.id).toMatch(/^[\w-]{22}$/);
  const seen = Object.values(item ?? {}).map((v) => Buffer.from(`${v}`, 'base64url').toString());
  expect(`${JSON.stringify(item)} ${seen}`).not.toMatch(/synthetic|note/);
});

test('a new revision is one more than the highest ever seen', async () => {
  await mine.save('one', 0);
  await mine.save('two', 1);
  const old = hestia.stored;
  await mine.save('three', 2);
  // The server comes back from a backup.
  hestia.stored = old;
  expect(await mine.save('four', 2)).toEqual({ kind: 'saved', rev: 4 });
  expect(hestia.written.at(-1)).toMatchObject({ base: 2, rev: 4 });
});

describe('a conflict', () => {
  test('returns the text that is there and overwrites nothing', async () => {
    await mine.save('one', 0);
    await theirs.load();
    await theirs.save('theirs', 1);
    const { stored } = hestia;
    const asked = hestia.written.length;
    expect(await mine.save('mine', 1)).toEqual({ kind: 'note', rev: 2, text: 'theirs' });
    expect(hestia.stored).toBe(stored);
    expect(hestia.written.length).toBe(asked + 1);
    // On top of it, once the person has decided.
    expect(await mine.save('mine', 2)).toEqual({ kind: 'saved', rev: 3 });
    expect(await theirs.load()).toEqual({ kind: 'note', rev: 3, text: 'mine' });
  });

  test('with the same text counts as saved: the answer to a write was lost', async () => {
    hestia.loseAnswer = true;
    await expect(mine.save('one', 0)).rejects.toMatchObject({ code: 'unreachable' });
    expect(await mine.save('one', 0)).toEqual({ kind: 'saved', rev: 1 });
    expect(await mine.save('two', 1)).toEqual({ kind: 'saved', rev: 2 });
  });
});

describe('an older revision than the last seen', () => {
  test('is reported, also on a conflict, and one can save on top of it', async () => {
    await mine.save('one', 0);
    const old = hestia.stored;
    await mine.save('two', 1);
    hestia.stored = old;
    const older = { kind: 'older', rev: 1, seen: 2, text: 'one' };
    expect(await mine.load()).toEqual(older);
    expect(await mine.save('two', 2)).toEqual(older);
    // Even if the text is the same: it is still a server that has gone back.
    expect(await mine.save('one', 2)).toEqual(older);
    expect(await mine.save('two', 1)).toEqual({ kind: 'saved', rev: 3 });
  });

  test('a note that is gone is reported as well', async () => {
    await mine.save('one', 0);
    hestia.stored = null;
    expect(await mine.load()).toEqual({ kind: 'gone', rev: 0 });
    expect(await mine.save('two', 1)).toEqual({ kind: 'gone', rev: 0 });
    expect(await mine.save('two', 0)).toEqual({ kind: 'saved', rev: 2 });
  });
});

test('another vault has a note of its own: it does not even find this one', async () => {
  await mine.save('one', 0);
  const foreign = new NoteStore(openVault(createVault()), new MemoryKeeper(), hestia.records);
  expect(await foreign.load()).toEqual({ kind: 'none' });
});

describe('a record that does not open', () => {
  test('is reported, on loading and on saving, and stays as it is', async () => {
    await theirs.save('one', 0);
    hestia.spoil();
    const { stored } = hestia;
    expect(await mine.load()).toEqual({ kind: 'unreadable', rev: 1 });
    expect(await mine.save('mine', 0)).toEqual({ kind: 'unreadable', rev: 1 });
    expect(hestia.stored).toBe(stored);
    hestia.stored = null;
    expect(await mine.save('mine', 1)).toEqual({ kind: 'gone', rev: 0 });
    hestia.stored = stored;
    expect(await mine.save('mine', 1)).toEqual({ kind: 'saved', rev: 2 });
  });

  test('its revision does not count as seen, since anyone can claim one', async () => {
    await mine.save('one', 0);
    const own = hestia.stored;
    if (!own) throw new Error('Nothing was stored.');
    hestia.stored = { ...own, rev: 1_000_000 };
    expect(await mine.load()).toEqual({ kind: 'unreadable', rev: 1_000_000 });
    hestia.stored = own;
    expect(await mine.load()).toEqual({ kind: 'note', rev: 1, text: 'one' });
  });

  test('a deletion, another format and another kind of value do not count as the note', async () => {
    await mine.save('one', 0);
    const own = hestia.stored;
    if (!own) throw new Error('Nothing was stored.');
    const other = await vault.seal('notes', 'note', 1, { title: 'no text' });
    for (const change of [
      { deleted: true },
      { envelope: 2 },
      { body: other.toBase64({ alphabet: 'base64url', omitPadding: true }) },
      { body: '' },
    ]) {
      hestia.stored = { ...own, ...change };
      expect(await mine.load()).toEqual({ kind: 'unreadable', rev: 1 });
    }
  });
});

// SPDX-License-Identifier: Apache-2.0
import { beforeEach, describe, expect, test } from 'vitest';
import { NoteStore } from './note.ts';
import { FakeHestia, MemoryKeeper } from './testing.ts';

let hestia: FakeHestia;
/** Two browsers of one person: each remembers for itself what it has seen. */
let mine: NoteStore;
let theirs: NoteStore;
let keeper: MemoryKeeper;

beforeEach(() => {
  hestia = new FakeHestia();
  hestia.vaultState = 'unlocked';
  keeper = new MemoryKeeper();
  mine = new NoteStore(keeper, hestia.records);
  theirs = new NoteStore(new MemoryKeeper(), hestia.records);
});

test('a note goes there and back', async () => {
  expect(await mine.load()).toEqual({ kind: 'none' });
  expect(await mine.save('A synthetic note.', 0)).toEqual({ kind: 'saved', rev: 1 });
  expect(await mine.load()).toEqual({ kind: 'note', rev: 1, text: 'A synthetic note.' });
});

test('a new revision is above the highest ever seen', async () => {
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
    expect(await mine.save('mine', 1)).toEqual({ kind: 'note', rev: 2, text: 'theirs' });
    expect(hestia.stored).toBe(stored);
    // On top of it, once the person has decided.
    expect(await mine.save('mine', 2)).toEqual({ kind: 'saved', rev: 3 });
    expect(await theirs.load()).toEqual({ kind: 'note', rev: 3, text: 'mine' });
  });

  test('with the same text counts as saved: the answer to a write was lost', async () => {
    hestia.loseAnswer = true;
    await expect(mine.save('one', 0)).rejects.toMatchObject({ code: 'unreachable' });
    expect(await mine.save('one', 0)).toEqual({ kind: 'saved', rev: 1 });
    expect(await mine.save('two', 1)).toMatchObject({ kind: 'saved' });
  });
});

describe('an older revision than the last seen', () => {
  test('is reported, also on a conflict, and one can save on top of it', async () => {
    await mine.save('one', 0);
    const old = hestia.stored;
    await mine.save('two', 1);
    hestia.stored = old;
    const older = { kind: 'older', rev: 1, text: 'one' };
    expect(await mine.load()).toEqual(older);
    expect(await mine.save('two', 2)).toEqual(older);
    // Even if the text is the same: it is still a server that has gone back.
    expect(await mine.save('one', 2)).toEqual(older);
    expect(await mine.save('two', 1)).toEqual({ kind: 'saved', rev: 3 });
  });

  test('another tab that saves while this one reads is no server gone back', async () => {
    await mine.save('one', 0);
    const tab = new NoteStore(keeper, hestia.records);
    /** The server has answered, and before this tab goes on the other one saves. */
    const overtaken = (work: 'get' | 'write', save: () => Promise<unknown>) =>
      new NoteStore(keeper, {
        ...hestia.records,
        [work]: async (sent: never) => {
          const answer = await hestia.records[work](sent);
          await save();
          return answer;
        },
      });
    const reading = overtaken('get', () => tab.save('two', 1));
    expect(await reading.load()).toEqual({ kind: 'note', rev: 1, text: 'one' });
    // The same with the record that comes back on a conflict.
    const writing = overtaken('write', () => tab.save('three', 2));
    expect(await writing.save('mine', 1)).toEqual({ kind: 'note', rev: 2, text: 'two' });
    // Seen is seen, all the same.
    expect(keeper.entries.seen).toBeGreaterThan(2);
  });

  test('a note that is gone is reported as well', async () => {
    await mine.save('one', 0);
    hestia.stored = null;
    expect(await mine.load()).toEqual({ kind: 'gone', rev: 0 });
    expect(await mine.save('two', 1)).toEqual({ kind: 'gone', rev: 0 });
    expect(await mine.save('two', 0)).toEqual({ kind: 'saved', rev: 2 });
  });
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
    hestia.spoil(1_000_000);
    expect(await mine.load()).toEqual({ kind: 'unreadable', rev: 1_000_000 });
    hestia.stored = own;
    expect(await mine.load()).toEqual({ kind: 'note', rev: 1, text: 'one' });
  });

  test('a deletion and another kind of value do not count as the note', async () => {
    const ref = { collection: 'notes', key: 'note' };
    const outside = { id: 'synthetic', rev: 1, seq: 1 };
    for (const stored of [
      { ...outside, ...ref, state: 'deleted' },
      { ...outside, ...ref, state: 'ok', value: { title: 'no text' } },
      { ...outside, ...ref, state: 'ok', value: null },
    ] as const) {
      hestia.stored = stored;
      expect(await mine.load()).toEqual({ kind: 'unreadable', rev: 1 });
    }
  });
});

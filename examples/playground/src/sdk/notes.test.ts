// SPDX-License-Identifier: Apache-2.0
import { beforeEach, expect, test } from 'vitest';
import { FakeServer } from '../testing.ts';
import { deleteAll, deleteNote, notesOf, saveNote, writeMany } from './notes.ts';
import type { Hestia } from './planned.ts';
import { Sync } from './sync.ts';

let server: FakeServer;
let one: Hestia;
let two: Hestia;
beforeEach(async () => {
  server = new FakeServer();
  one = await server.device();
  two = await server.device();
});
const pulled = async (hestia: Hestia) => {
  const sync = new Sync(hestia);
  await sync.pull();
  return notesOf(sync.state());
};

test('a note is written, changed and deleted', async () => {
  expect(await saveNote(one, { key: 'a', text: 'first', rev: 0 })).toEqual({ kind: 'saved' });
  expect(await saveNote(one, { key: 'a', text: 'second', rev: 1 })).toEqual({ kind: 'saved' });
  expect(await pulled(two)).toEqual([{ key: 'a', text: 'second', rev: 2 }]);
  expect(await deleteNote(one, { key: 'a', text: 'second', rev: 2 })).toEqual({ kind: 'saved' });
  expect(await pulled(two)).toEqual([]);
});

test('whoever comes second is asked, and can then write on top', async () => {
  await saveNote(one, { key: 'a', text: 'base', rev: 0 });
  await saveNote(one, { key: 'a', text: 'mine', rev: 1 });
  const answer = await saveNote(two, { key: 'a', text: 'theirs', rev: 1 });
  expect(answer).toEqual({ kind: 'conflict', current: { key: 'a', text: 'mine', rev: 2 } });
  expect(await saveNote(two, { key: 'a', text: 'theirs', rev: 2 })).toEqual({ kind: 'saved' });
  expect(await pulled(one)).toEqual([{ key: 'a', text: 'theirs', rev: 3 }]);
});

test('a note deleted elsewhere says so, and can be written again', async () => {
  await saveNote(one, { key: 'a', text: 'base', rev: 0 });
  await deleteNote(one, { key: 'a', text: 'base', rev: 1 });
  const answer = await saveNote(two, { key: 'a', text: 'still mine', rev: 1 });
  expect(answer).toEqual({ kind: 'conflict', current: { key: 'a', text: null, rev: 2 } });
  expect(await saveNote(two, { key: 'a', text: 'still mine', rev: 2 })).toEqual({ kind: 'saved' });
});

test('many at once, and all of them away again, in as few requests as the limit allows', async () => {
  const before = server.writes;
  await writeMany(one, 250);
  expect(server.writes - before).toBe(3);
  const notes = await pulled(two);
  expect(notes).toHaveLength(250);
  expect(await deleteAll(two, notes)).toBe(0);
  expect(await pulled(one)).toEqual([]);
});

test('deleting all leaves what has changed meanwhile', async () => {
  await writeMany(one, 2);
  const notes = await pulled(two);
  await saveNote(one, { key: notes[0]?.key ?? '', text: 'changed', rev: 1 });
  expect(await deleteAll(two, notes)).toBe(1);
  expect((await pulled(one)).map(({ text }) => text)).toEqual(['changed']);
});

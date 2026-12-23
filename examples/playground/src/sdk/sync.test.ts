// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from 'hestia-client';
import { beforeEach, expect, test, vi } from 'vitest';
import { FakeServer } from '../testing.ts';
import { Sync } from './sync.ts';

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
});
const note = (key: string, text: string, base = 0) => ({
  collection: 'notes',
  key,
  base,
  value: { text },
});
const texts = (sync: Sync) =>
  sync
    .state()
    .items('notes')
    .map(({ value }) => (value as { text: string }).text);

test('a new device gets everything, over several pages', async () => {
  const one = await server.device();
  for (let i = 0; i < 5; i++) await one.records.write([note(`n${i}`, `text ${i}`)]);
  server.pageSize = 2;
  const sync = new Sync(await server.device());
  await sync.pull();
  expect(texts(sync)).toEqual(['text 0', 'text 1', 'text 2', 'text 3', 'text 4']);
  expect(sync.state()).toMatchObject({ cursor: 5, received: 5 });
});

test('a change and a deletion of another device arrive after its signal', async () => {
  const one = await server.device();
  await one.records.write([note('a', 'first'), note('b', 'second')]);
  const sync = new Sync(await server.device());
  const stop = sync.start();
  await vi.waitFor(() => expect(texts(sync)).toEqual(['first', 'second']));
  await one.records.write([note('a', 'changed', 2)]);
  await one.records.write([{ collection: 'notes', key: 'b', base: 2, deleted: true }]);
  await vi.waitFor(() => expect(texts(sync)).toEqual(['changed']));
  stop();
});

test('a signal during a run leads to one more run', async () => {
  const one = await server.device();
  const two = await server.device();
  const sync = new Sync(two);
  const { changes } = two.records;
  let asked = 0;
  two.records.changes = (async (options: { since: number }) => {
    const page = await changes(options);
    // Written after the page was read: only another run can bring it.
    if (asked++ === 0) {
      await one.records.write([note('late', 'late')]);
      void sync.pull();
      void sync.pull();
    }
    return page;
  }) as typeof changes;
  await sync.pull();
  expect(texts(sync)).toEqual(['late']);
  expect(asked).toBe(2);
});

test('a server set up anew or restored is read from the start', async () => {
  const one = await server.device();
  await one.records.write([note('old', 'gone after the restore'), note('b', 'b')]);
  const sync = new Sync(await server.device());
  await sync.pull();
  server.restore();
  await one.records.write([note('new', 'new')]);
  await sync.pull();
  expect(texts(sync)).toEqual(['new']);
});

test('a device away for longer than deletions are kept drops what is gone', async () => {
  const one = await server.device();
  await one.records.write([note('a', 'a'), note('b', 'b')]);
  const sync = new Sync(await server.device());
  await sync.pull();
  await one.records.write([{ collection: 'notes', key: 'a', base: 2, deleted: true }]);
  server.forgetDeletions();
  await sync.pull();
  expect(texts(sync)).toEqual(['b']);
});

test('a record that does not open is counted and does not stop the rest', async () => {
  const one = await server.device();
  await one.records.write([note('a', 'a'), note('b', 'b')]);
  server.spoil('a');
  const sync = new Sync(await server.device());
  await sync.pull();
  expect(texts(sync)).toEqual(['b']);
  expect(sync.state().unreadable).toBe(1);
});

test('an error is told, and the next run goes on where this one stopped', async () => {
  const one = await server.device();
  await one.records.write([note('a', 'a')]);
  const sync = new Sync(await server.device());
  server.reachable = false;
  await expect(sync.pull()).rejects.toBeInstanceOf(HestiaError);
  server.reachable = true;
  await sync.pull();
  expect(texts(sync)).toEqual(['a']);
});

test('comparing finds what this device has not got, without fetching it', async () => {
  const one = await server.device();
  await one.records.write([note('a', 'a'), note('b', 'b')]);
  const sync = new Sync(await server.device());
  await sync.pull();
  expect(await sync.compare()).toEqual({ same: 2, different: 0 });
  await one.records.write([note('a', 'newer', 2), note('c', 'c')]);
  await one.records.write([{ collection: 'notes', key: 'b', base: 2, deleted: true }]);
  expect(await sync.compare()).toEqual({ same: 0, different: 3 });
  expect(texts(sync)).toEqual(['a', 'b']);
});

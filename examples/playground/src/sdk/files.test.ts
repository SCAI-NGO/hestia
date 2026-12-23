// SPDX-License-Identifier: Apache-2.0

import type { Hestia } from 'hestia-client';
import { beforeEach, expect, test } from 'vitest';
import { FakeServer } from '../testing.ts';
import { deleteFile, deleteLeftovers, download, filesOf, findLeftovers, upload } from './files.ts';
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
  return filesOf(sync.state());
};
const file = () => new File(['0123456789'], 'digits.txt', { type: 'text/plain' });

test('a file sent by one device is there on the other, with its name and type', async () => {
  const steps: number[] = [];
  await upload(one, 'k', file(), { onProgress: (sent) => steps.push(sent) });
  const [found] = await pulled(two);
  if (!found) throw new Error('No file.');
  expect(found).toMatchObject({ name: 'digits.txt', type: 'text/plain', size: 10 });
  const content = await download(two, found);
  expect(await content.text()).toBe('0123456789');
  expect(content.type).toBe('text/plain');
  expect(await (await download(two, found, { start: 2, end: 5 })).text()).toBe('234');
  expect(steps.at(-1)).toBe(10);
});

test('an upload that breaks off goes on with the same key, and only then is there a file', async () => {
  const breaking = new AbortController();
  const attempt = upload(one, 'k', file(), {
    onProgress: () => breaking.abort(),
    signal: breaking.signal,
  });
  await expect(attempt).rejects.toThrow();
  expect(await pulled(two)).toEqual([]);
  await upload(one, 'k', file());
  expect(await pulled(two)).toHaveLength(1);
});

test('deleting takes the entry and the content', async () => {
  await upload(one, 'k', file());
  const [found] = await pulled(two);
  if (!found) throw new Error('No file.');
  await deleteFile(two, found);
  expect(await pulled(one)).toEqual([]);
  expect((await one.blobs.list()).blobs).toEqual([]);
});

test('content without an entry is a leftover only once it is two days old', async () => {
  await upload(one, 'kept', file());
  await one.blobs.upload('lost', new Blob(['lost']));
  const known = await pulled(two);
  expect(await findLeftovers(two, known, server.today)).toEqual([]);
  expect(await findLeftovers(two, known, server.today + 1)).toEqual([]);
  const left = await findLeftovers(two, known, server.today + 2);
  expect(left).toHaveLength(1);
  await deleteLeftovers(two, left);
  expect((await one.blobs.list()).blobs).toHaveLength(1);
});

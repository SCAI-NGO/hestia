// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { Device, passphrase } from './device.ts';

const MiB = 1_048_576;
/** Three pieces, of which no two are alike. */
const content = new Uint8Array(9 * MiB).map((_, i) => (i * 7) ^ (i >> 11));
const file = new Blob([content]);

let core: TestServer;
let one: Device;
let two: Device;
beforeEach(async () => {
  core = new TestServer();
  setSystemTime(new Date(core.time));
  const cookie = cookieFrom(await core.setUp());
  one = await Device.connect(core, cookie);
  two = await Device.connect(core, cookie);
  await one.hestia.vault.create(passphrase);
  const { code } = await one.hestia.vault.createDeviceCode({ passphrase });
  await two.hestia.vault.join(code, passphrase);
});
afterEach(() => {
  setSystemTime();
  core.stop();
});

const same = async (blob: Blob | null, start = 0, end = content.length) => {
  const bytes = new Uint8Array((await blob?.arrayBuffer()) ?? []);
  expect(bytes.length).toBe(end - start);
  expect(Buffer.compare(bytes, content.subarray(start, end))).toBe(0);
};
const parts = () => one.calls.filter(({ method }) => method === 'PATCH');

test('goes from one device to the other, in part as well', async () => {
  const progress: number[] = [];
  const onProgress = (sent: number) => progress.push(sent);
  const { id, size } = await one.hestia.blobs.upload('picture', file, { onProgress });
  expect(size).toBe(content.length);
  expect(progress).toEqual([4 * MiB, 8 * MiB, 9 * MiB]);
  await same(await two.hestia.blobs.download(id));

  for (const [start, end] of [
    [0, 10],
    [4 * MiB - 5, 4 * MiB + 5],
    [5 * MiB, 5 * MiB + 1],
    [1, 9 * MiB],
    [8 * MiB, 20 * MiB],
    [20 * MiB, 30 * MiB],
    [7, 7],
    [0, 0],
  ] as const) {
    const [from, to] = [Math.min(start, content.length), Math.min(end, content.length)];
    await same(await two.hestia.blobs.download(id, { start, end }), from, to);
  }
  two.calls.length = 0;
  await two.hestia.blobs.download(id, { start: 5 * MiB, end: 6 * MiB });
  expect(two.calls.map(({ init }) => new Headers(init.headers).get('Range'))).toEqual([
    'bytes=0-3',
    `bytes=${4 + 4 * MiB + 16}-${4 + 8 * MiB + 31}`,
  ]);
});

test('an empty file is one, too', async () => {
  const { id } = await one.hestia.blobs.upload('empty', new Blob([]));
  expect((await two.hestia.blobs.download(id))?.size).toBe(0);
});

test('an upload that breaks off goes on where it stopped', async () => {
  let sent = 0;
  one.intercept = ({ method }) => {
    if (method === 'PATCH' && ++sent === 2) throw new TypeError('Failed to fetch');
    return undefined;
  };
  await expect(one.hestia.blobs.upload('a', file)).rejects.toMatchObject({ code: 'unreachable' });
  one.calls.length = 0;
  const { id } = await one.hestia.blobs.upload('a', file);
  expect(parts().map(({ init }) => new Headers(init.headers).get('Upload-Offset'))).toEqual([
    `${4 + 4 * MiB + 16}`,
    `${4 + 8 * MiB + 32}`,
  ]);
  await same(await two.hestia.blobs.download(id));
  // Once more, and nothing is sent at all.
  one.calls.length = 0;
  expect((await one.hestia.blobs.upload('a', file)).id).toBe(id);
  expect(parts()).toEqual([]);
});

test('also in the middle of a part, and when the last answer got lost', async () => {
  await expect(
    one.hestia.blobs.upload('a', file, { signal: AbortSignal.abort() }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  one.answered = ({ path }) => {
    if (path.endsWith('/commit')) throw new TypeError('Failed to fetch');
  };
  await expect(one.hestia.blobs.upload('a', file)).rejects.toMatchObject({ code: 'unreachable' });
  one.answered = () => {};
  const { id } = await one.hestia.blobs.upload('a', file);
  await same(await two.hestia.blobs.download(id));
});

test('an app can give up', async () => {
  const stop = new AbortController();
  const upload = one.hestia.blobs.upload('a', file, {
    signal: stop.signal,
    onProgress: () => stop.abort(),
  });
  await expect(upload).rejects.toMatchObject({ name: 'AbortError' });
  expect(parts()).toHaveLength(1);
});

test('is listed and deleted; what is not there is null', async () => {
  const { id } = await one.hestia.blobs.upload('a', new Blob(['synthetic']));
  const { blobs, more } = await two.hestia.blobs.list();
  expect({ blobs, more }).toEqual({
    blobs: [{ id, size: 9 + 4 + 16, day: Math.floor(core.time / 86_400_000) }],
    more: false,
  });
  expect((await two.hestia.blobs.list(id)).blobs).toEqual([]);
  await two.hestia.blobs.delete(id);
  await two.hestia.blobs.delete(id);
  expect(await one.hestia.blobs.download(id)).toBeNull();
  for (const wrong of ['', '../records', '..']) {
    await expect(one.hestia.blobs.download(wrong)).rejects.toMatchObject({ code: 'refused' });
    await expect(one.hestia.blobs.delete(wrong)).rejects.toMatchObject({ code: 'refused' });
  }
});

test('a part beyond the end is empty only if the file really ends there', async () => {
  const { id } = await one.hestia.blobs.upload('a', file);
  const cut = 4 + 4 * MiB + 16;
  // The server claims that the first piece is all there is. Its bytes are genuine.
  two.intercept = async ({ path, init }) => {
    if (!path.includes('/blobs/')) return undefined;
    const answer = await core.request(path, { headers: init.headers as Record<string, string> });
    const all = new Uint8Array(await answer.arrayBuffer());
    const [, first] = /^bytes (\d+)/.exec(answer.headers.get('Content-Range') ?? '') ?? [];
    const bytes = all.slice(0, cut - Number(first));
    const end = Number(first) + bytes.length - 1;
    return new Response(bytes, {
      status: 206,
      headers: { 'Content-Range': `bytes ${first}-${end}/${cut}` },
    });
  };
  // How an app reads a large file: piece by piece, until nothing comes.
  for (const range of [
    { start: 4 * MiB, end: 8 * MiB },
    { start: 4 * MiB - 10, end: 5 * MiB },
    { start: 20 * MiB, end: 30 * MiB },
  ]) {
    await expect(two.hestia.blobs.download(id, range)).rejects.toMatchObject({
      code: 'unreadable',
    });
  }
});

test('a server that gives other bytes, or too few, is found out', async () => {
  const { id } = await one.hestia.blobs.upload('a', file);
  const other = await one.hestia.blobs.upload('b', file);
  const size = 4 + 9 * MiB + 48;
  const answer = (bytes: Uint8Array<ArrayBuffer>, start: number, total = size) =>
    new Response(bytes, {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${start + bytes.length - 1}/${total}` },
    });
  const piece = 4 * MiB + 20;
  const raw = async (which: string) => {
    const response = await core.request(`/api/v1/blobs/${which}`, {
      headers: { ...(two.calls.at(-1)?.init.headers as object), Range: 'bytes=0-' },
    });
    return new Uint8Array(await response.arrayBuffer());
  };
  await two.hestia.blobs.list();
  const [mine, theirs] = [await raw(id), await raw(other.id)];
  expect([mine.length, theirs.length]).toEqual([size, size]);
  for (const [bytes, total, code] of [
    [theirs.slice(0, piece), size, 'unreadable'],
    // Cut off after the first piece, as if that were all.
    [mine.slice(0, piece), piece, 'unreadable'],
    [mine.slice(0, 100), size, 'refused'],
  ] as const) {
    two.intercept = ({ path }) => (path.includes('/blobs/') ? answer(bytes, 0, total) : undefined);
    await expect(two.hestia.blobs.download(id)).rejects.toMatchObject({ code });
  }
});

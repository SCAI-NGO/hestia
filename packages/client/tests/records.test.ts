// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { HestiaError, type Written } from '../src/index.ts';
import { Device, passphrase } from './device.ts';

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

const note = (key: string) => ({ collection: 'notes', key });
const ok = (result: Written | undefined) => {
  if (result?.status !== 'ok') throw new Error(`${result?.status}`);
  return result.rev;
};
const put = async (device: Device, key: string, base: number, value: unknown) =>
  ok((await device.hestia.records.write([{ ...note(key), base, value }])).results[0]);

test('goes from one device to the other, and the server sees nothing of it', async () => {
  const secret = 'A synthetic note, ä 🦊';
  one.calls.length = 0;
  const rev = await put(one, 'shopping list', 0, { text: secret });
  const { records } = await two.hestia.records.get([note('nothing'), note('shopping list')]);
  expect(records).toEqual([
    null,
    {
      ...note('shopping list'),
      id: await one.hestia.records.idOf('notes', 'shopping list'),
      rev,
      seq: 1,
      state: 'ok',
      value: { text: secret },
    },
  ]);
  const sent = one.calls.map(({ init }) => String(init.body));
  const inside = sent.flatMap((body) =>
    [...body.matchAll(/"body":"([\w-]+)"/g)].map(([, text]) => Buffer.from(`${text}`, 'base64url')),
  );
  expect(inside.length).toBeGreaterThan(0);
  expect(`${sent} ${inside}`).not.toMatch(/synthetic|notes|shopping/);
});

test('the feed gives both, and what this version of the app does not know stays closed', async () => {
  const rev = await put(one, 'a', 0, 1);
  await one.hestia.records.write([{ ...note('a'), base: rev, deleted: true }]);
  await put(one, 'b', 0, 2);
  const [head] = (await two.raw.records.changes({ since: 0 })).records.slice(-1);
  await two.raw.records.write([
    { ...item(head), id: 'A'.repeat(22) },
    { ...item(head), collection: `${'B'.repeat(21)}A` },
  ]);
  const { records, next } = await two.hestia.records.changes({ since: 0 });
  expect(records).toMatchObject([
    { state: 'deleted', ...note('a') },
    { state: 'ok', ...note('b'), value: 2 },
    { state: 'unreadable', collection: 'notes' },
    { state: 'unreadable', collection: null },
  ]);
  expect(next).toBe(5);
  const heads = await two.hestia.records.changes({ since: 0, bodies: false });
  expect(heads.records.map(({ collection }) => collection)).toEqual([
    'notes',
    'notes',
    'notes',
    null,
  ]);
  expect(heads.records[1]?.id).toBe(await two.hestia.records.idOf('notes', 'b'));
});
const item = (record: { seq: number } | undefined) => {
  const { seq: _, ...rest } = record as { seq: number } & Parameters<
    Device['raw']['records']['write']
  >[0][number];
  return { ...rest, base: 0 };
};

test('a conflict gives what is there, and nothing is overwritten', async () => {
  const rev = await put(one, 'a', 0, 'one');
  const newer = await put(two, 'a', rev, 'two');
  const write = (base: number) =>
    one.hestia.records.write([
      { ...note('a'), base, value: 'three' },
      { ...note('b'), base: 0, value: 'new' },
    ]);
  const { results } = await write(rev);
  expect(results).toMatchObject([
    { status: 'conflict', current: { state: 'ok', value: 'two', rev: newer } },
    { status: 'not_written' },
  ]);
  expect((await write(newer)).results.map(({ status }) => status)).toEqual(['ok', 'ok']);
  // One the server has never had.
  const missing = [{ ...note('c'), base: 5, value: 1 }];
  expect((await one.hestia.records.write(missing)).results).toEqual([
    { status: 'conflict', current: null },
  ]);
});

test('a write whose answer was lost can be repeated', async () => {
  const items = [
    { ...note('a'), base: 0, value: { text: 'same' } },
    { ...note('b'), base: await put(one, 'b', 0, 1), deleted: true as const },
  ];
  let broken = true;
  one.answered = ({ path }) => {
    if (broken && path.endsWith('/batch')) throw new TypeError('Failed to fetch');
  };
  await expect(one.hestia.records.write(items)).rejects.toMatchObject({ code: 'unreachable' });
  broken = false;
  const { results } = await one.hestia.records.write(items);
  const { records } = await one.hestia.records.get(items);
  expect(results).toEqual(
    records.map((record) => ({ status: 'ok', rev: record?.rev ?? 0, seq: record?.seq ?? 0 })),
  );
  expect(records).toMatchObject([{ value: { text: 'same' } }, { state: 'deleted' }]);

  // As a whole or not at all: here one of them has changed since.
  await put(two, 'a', records[0]?.rev ?? 0, 'other');
  const again = await one.hestia.records.write(items);
  expect(again.results.map(({ status }) => status)).toEqual(['conflict', 'conflict']);
  const each = await one.hestia.records.write(items, { mode: 'each' });
  expect(each.results.map(({ status }) => status)).toEqual(['conflict', 'ok']);
});

test('a new revision is above every one sent before, whether or not it seemed to arrive', async () => {
  const base = await put(one, 'a', 0, 'start');
  const [start] = (await two.hestia.records.get([note('a')])).records;
  one.intercept = ({ path }) => {
    if (path.endsWith('/batch')) throw new TypeError('Failed to fetch');
    return undefined;
  };
  // A server that hides this write could bring it back later. Then it must look older than the next.
  await expect(put(one, 'a', base, 'hidden')).rejects.toMatchObject({ code: 'unreachable' });
  const sent = JSON.parse(String(one.calls.at(-1)?.init.body)).items[0].rev;
  const back = one.reloaded(core);
  await back.hestia.vault.unlock({ passphrase });
  expect(start?.rev).toBe(base);
  expect(await put(back, 'a', base, 'next')).toBeGreaterThan(sent);

  const seen = 1e12;
  const { results } = await two.hestia.records.write([{ ...note('x'), base: 0, seen, value: 1 }]);
  expect(ok(results[0])).toBeGreaterThan(seen);
});

test('two tabs of a device take no step twice', async () => {
  const revs = await Promise.all(Array.from({ length: 10 }, (_, n) => put(one, `${n}`, 0, n)));
  expect(new Set(revs).size).toBe(10);
});

test('the same content below what the app has seen is a server gone back, not a repeated write', async () => {
  const rev = await put(one, 'a', 0, 'old');
  for (const more of [{ base: rev + 5 }, { base: 0, seen: rev + 5 }]) {
    const { results } = await one.hestia.records.write([{ ...note('a'), ...more, value: 'old' }]);
    expect(results).toMatchObject([{ status: 'conflict', current: { rev } }]);
  }
});

test('what is unreadable can be replaced', async () => {
  const rev = await put(one, 'a', 0, 'one');
  const [stored] = (await one.raw.records.changes({ since: 0 })).records;
  if (!stored) throw new Error('nothing');
  const { seq: _, ...rest } = stored;
  await one.raw.records.write([{ ...rest, base: rev, rev: rev + 1 }]);
  expect((await one.hestia.records.get([note('a')])).records).toEqual([
    { id: stored.id, rev: rev + 1, seq: 2, state: 'unreadable', collection: 'notes' },
  ]);
  const { results } = await one.hestia.records.write([{ ...note('a'), base: rev, value: 2 }]);
  expect(results).toMatchObject([{ status: 'conflict', current: { state: 'unreadable' } }]);
  await put(one, 'a', rev + 1, 'new');
});

test('what cannot work is refused before it is sent', async () => {
  await put(one, 'a', 0, 1);
  one.calls.length = 0;
  const { records } = one.hestia;
  const code = (work: Promise<unknown>) =>
    work.then(
      () => 'fine',
      (error) => (error instanceof HestiaError ? error.code : error.name),
    );
  const other = { collection: 'unheard of', key: 'a' };
  expect(await code(records.write([{ ...other, base: 0, value: 1 }]))).toBe('refused');
  expect(await code(records.get([other]))).toBe('refused');
  const long = 'a'.repeat(1_048_576);
  expect(await code(records.write([{ ...note('b'), base: 0, value: long }]))).toBe('too_large');
  expect(await code(records.write([{ ...note('b'), base: 0, value: undefined }]))).toBe(
    'TypeError',
  );
  const many = Array.from({ length: 101 }, (_, n) => note(`${n}`));
  expect(await code(records.get(many))).toBe('too_large');
  expect(one.calls).toEqual([]);
});

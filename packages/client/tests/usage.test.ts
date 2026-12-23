// SPDX-License-Identifier: Apache-2.0
import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { HestiaError } from '../src/index.ts';
import { Device, passphrase } from './device.ts';

let core: TestServer;
afterEach(() => {
  setSystemTime();
  core.stop();
});

async function device(limit?: number): Promise<Device> {
  core = new TestServer(limit ? { HESTIA_SPACE_LIMIT_BYTES: String(limit) } : {});
  setSystemTime(new Date(core.time));
  const one = await Device.connect(core, cookieFrom(await core.setUp()));
  await one.hestia.vault.create(passphrase);
  return one;
}

const note = (key: string, letters: number) => ({
  collection: 'notes',
  key,
  base: 0,
  value: 'a'.repeat(letters),
});

test('says what is stored, and that nobody has set a limit', async () => {
  const { hestia } = await device();
  const { bytes } = await hestia.usage();
  await hestia.records.write([note('one', 5000)]);
  const after = await hestia.usage();
  expect(after.bytes).toBeGreaterThan(bytes + 5000);
  expect(after.left).toBeNull();
});

test('without room, writing fails with `full`, while reading and deleting go on', async () => {
  const { hestia } = await device(40_000);
  const [first] = (await hestia.records.write([note('one', 10_000)])).results;
  const { left } = await hestia.usage();
  expect(left).toBeLessThan(30_000);

  for (const work of [
    () => hestia.records.write([note('two', 60_000)]),
    () => hestia.blobs.upload('file', new Blob([new Uint8Array(60_000)])),
  ]) {
    const error = await work().then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(HestiaError);
    expect(error).toMatchObject({ code: 'full' });
  }

  const [kept] = (await hestia.records.get([{ collection: 'notes', key: 'one' }])).records;
  expect(kept?.state).toBe('ok');
  const base = first?.status === 'ok' ? first.rev : 0;
  await hestia.records.write([{ collection: 'notes', key: 'one', base, deleted: true }]);
  expect((await hestia.usage()).left).toBeGreaterThan(left ?? 0);
});

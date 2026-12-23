// SPDX-License-Identifier: Apache-2.0

// The vault against the real server, as an app sees it. Its details are tested in hestia-vault.
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { HestiaError, type HestiaErrorCode, readDeviceCode } from '../src/index.ts';
import { Device, passphrase } from './device.ts';

let core: TestServer;
let cookie: string;
let one: Device;
let two: Device;
beforeEach(async () => {
  core = new TestServer();
  setSystemTime(new Date(core.time));
  cookie = cookieFrom(await core.setUp());
  one = await Device.connect(core, cookie);
  two = await Device.connect(core, cookie);
});
afterEach(() => {
  setSystemTime();
  core.stop();
});

const fails = async (work: Promise<unknown>, code: HestiaErrorCode) => {
  const error = await work.then(
    () => 'nothing',
    (reason) => reason,
  );
  expect(error).toBeInstanceOf(HestiaError);
  expect(error.code).toBe(code);
};
const note = { collection: 'notes', key: 'a' } as const;
const read = async (device: Device) => (await device.hestia.records.get([note])).records[0];

test('nothing is read or written while it is locked', async () => {
  const { vault, records, blobs } = one.hestia;
  const attempts = () => [
    records.write([{ ...note, base: 0, value: 1 }]),
    records.get([note]),
    records.changes({ since: 0 }),
    records.changes({ since: 0, bodies: false }),
    records.idOf('notes', 'a'),
    blobs.upload('a', new Blob(['x'])),
    blobs.download('A'.repeat(22)),
    vault.seal('draft', 1),
  ];
  for (const attempt of attempts()) await fails(attempt, 'locked');
  await vault.create(passphrase);
  await records.write([{ ...note, base: 0, value: 1 }]);
  vault.lock();
  one.calls.length = 0;
  for (const attempt of attempts()) await fails(attempt, 'locked');
  expect(one.calls).toEqual([]);

  const back = one.reloaded(core);
  expect(await back.hestia.vault.state()).toBe('locked');
  await fails(back.hestia.vault.unlock({ passphrase: 'something else' }), 'wrong_passphrase');
  await back.hestia.vault.unlock({ passphrase });
  expect(await read(back)).toMatchObject({ value: 1 });
});

test('the second device joins by code, the third by recovery key', async () => {
  await one.hestia.vault.create(passphrase);
  await one.hestia.records.write([{ ...note, base: 0, value: 'synthetic' }]);
  await fails(two.hestia.vault.create(passphrase), 'vault_exists');

  const { code, used } = await one.hestia.vault.createDeviceCode({ passphrase });
  await two.hestia.vault.join(code, 'a passphrase of its own');
  expect(await used()).toBe(true);
  expect(await read(two)).toMatchObject({ value: 'synthetic' });

  const recoveryKey = await two.hestia.vault.createRecoveryKey({
    passphrase: 'a passphrase of its own',
  });
  const three = await Device.connect(core, cookie);
  await three.hestia.vault.restore(recoveryKey, passphrase);
  expect(await read(three)).toMatchObject({ value: 'synthetic' });
});

test('a new device learns from a code where to sign in', async () => {
  await one.hestia.vault.create(passphrase);
  const { code } = await one.hestia.vault.createDeviceCode({ passphrase });
  expect(readDeviceCode(code)).toEqual({ address: 'https://hestia.example' });
  for (const text of ['', 'https://hestia.example', code.slice(0, 40)]) {
    expect(readDeviceCode(text)).toBeNull();
  }
});

test('a code ends by the server’s clock', async () => {
  await one.hestia.vault.create(passphrase);
  const { code } = await one.hestia.vault.createDeviceCode({ passphrase });
  // The new device's clock is an hour behind; it does not matter.
  core.time += 599_000;
  setSystemTime(new Date(core.time - 3_600_000));
  await two.raw.envelopes.list();
  core.time += 1000;
  await fails(two.hestia.vault.join(code, passphrase), 'bad_code');
});

test('a lost device is out, and what is written afterwards is closed to it', async () => {
  await one.hestia.vault.create(passphrase);
  const { code } = await one.hestia.vault.createDeviceCode({ passphrase });
  await two.hestia.vault.join(code, passphrase);
  await one.hestia.records.write([{ ...note, base: 0, value: 'before' }]);
  await read(two);

  await one.hestia.vault.removeOtherDevices({ passphrase });
  await fails(read(two), 'signed_out');
  const base = (await read(one))?.rev ?? 0;
  await one.hestia.records.write([{ ...note, base, value: 'after' }]);

  // It connects again with the vault it still has. For that it takes the password, not just the device.
  await expect(Device.connect(core, cookie)).rejects.toThrow();
  const again = await Device.connect(core, cookieFrom(await core.signIn()));
  for (const [key, value] of two.store.entries) {
    if (key.startsWith('vault:')) again.store.entries.set(key, value);
  }
  await again.hestia.vault.unlock({ passphrase });
  await fails(read(again), 'key_changed');
  // Another tab of it was open all the time. It has the new access from the store they share, but no new key.
  for (const [key, value] of again.store.entries) two.store.entries.set(key, value);
  await fails(
    two.hestia.records.write([{ ...note, base, value: 'with the old key' }]),
    'key_changed',
  );
  const next = await one.hestia.vault.createDeviceCode({ passphrase });
  await again.hestia.vault.join(next.code, passphrase);
  expect(await read(again)).toMatchObject({ value: 'after' });
});

test('somebody else in the same browser gets nothing encrypted with the first one’s key', async () => {
  await one.hestia.vault.create(passphrase);
  await one.hestia.records.write([{ ...note, base: 0, value: 'synthetic' }]);
  const other = new TestServer();
  const second = await Device.connect(other, cookieFrom(await other.setUp()));
  // They sign in where the first one's vault is still open.
  const place = [...second.store.entries.keys()].find((key) => key.startsWith('tokens:')) ?? '';
  const [mine, theirs] = [one.store.entries.get(place), second.store.entries.get(place)];
  one.store.entries.set(place, theirs);
  const before = one.calls.length;
  await fails(one.hestia.records.write([{ ...note, base: 0, value: 'synthetic' }]), 'other_vault');
  expect(one.calls.slice(before)).toEqual([]);
  await second.hestia.vault.create(passphrase);
  // And back.
  one.store.entries.set(place, mine);
  expect(await read(one)).toMatchObject({ value: 'synthetic' });
  other.stop();
});

test('a server set up anew learns whose data it gets, once the person says so', async () => {
  await one.hestia.vault.create(passphrase);
  const other = new TestServer();
  const fresh = await Device.connect(other, cookieFrom(await other.setUp()));
  for (const [key, value] of one.store.entries) {
    if (key.startsWith('vault:')) fresh.store.entries.set(key, value);
  }
  await fresh.hestia.vault.unlock({ passphrase });
  await fails(read(fresh), 'other_vault');
  await fresh.hestia.vault.moveHere({ passphrase });
  expect(await read(fresh)).toBeNull();
  expect((await fresh.raw.envelopes.list()).map(({ label }) => label)).toEqual(['vault']);
  other.stop();
});

test('what stays on the device can be sealed without the server', async () => {
  await one.hestia.vault.create(passphrase);
  const back = one.reloaded(core);
  await back.hestia.vault.unlock({ passphrase });
  back.intercept = () => {
    throw new TypeError('Failed to fetch');
  };
  const sealed = await back.hestia.vault.seal('draft', { text: 'synthetic' });
  expect(Buffer.from(sealed).includes('synthetic')).toBe(false);
  expect(await back.hestia.vault.open('draft', sealed)).toEqual({ text: 'synthetic' });
  await fails(back.hestia.vault.open('other', sealed), 'unreadable');
  await fails(read(back), 'unreachable');
});

test('signing out leaves it, and forgetting removes it', async () => {
  await one.hestia.vault.create(passphrase);
  await one.hestia.signOut();
  expect(await one.hestia.vault.state()).toBe('unlocked');
  await one.hestia.vault.forget();
  expect(await one.hestia.vault.state()).toBe('none');
  expect([...one.store.entries.keys()].filter((key) => key.startsWith('vault:'))).toEqual([]);
});

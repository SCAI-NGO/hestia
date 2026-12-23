// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { envelopeLimits } from 'hestia-protocol';
import { HestiaError } from '../src/index.ts';
import { Device } from './device.ts';

let core: TestServer;
let one: Device;
let two: Device;
beforeEach(async () => {
  core = new TestServer();
  setSystemTime(new Date(core.time));
  const cookie = cookieFrom(await core.setUp());
  one = await Device.connect(core, cookie);
  two = await Device.connect(core, cookie);
});
afterEach(() => {
  setSystemTime();
  core.stop();
});

test('one device leaves a wrapped key for the other', async () => {
  const { envelopes } = one.raw;
  const written = await envelopes.put('device.two', { base: 0, body: 'AAAA' });
  if (written.status !== 'ok') throw new Error('a conflict');
  const { rev } = written;
  expect(await two.raw.envelopes.list()).toEqual([{ label: 'device.two', rev, expiresAt: null }]);
  const found = await two.raw.envelopes.get('device.two');
  expect(found).toEqual({ label: 'device.two', rev, expiresAt: null, body: 'AAAA' });
  // Both change it: the second is told.
  expect((await two.raw.envelopes.put('device.two', { base: rev, body: 'AAAB' })).status).toBe(
    'ok',
  );
  expect(await envelopes.put('device.two', { base: rev, body: 'AAAC' })).toMatchObject({
    status: 'conflict',
    current: { body: 'AAAB' },
  });
  await envelopes.delete('device.two');
  await envelopes.delete('device.two');
  expect(await envelopes.get('device.two')).toBeNull();
});

test('what cannot work is refused before it is sent', async () => {
  const { envelopes } = one.raw;
  const before = one.calls.length;
  const code = (work: Promise<unknown>) =>
    work.then(
      () => 'fine',
      (error) => (error instanceof HestiaError ? error.code : 'other'),
    );
  for (const label of ['', '..', '.', '../records', 'a/b', 'Key', 'a?b']) {
    expect(await code(envelopes.get(label))).toBe('refused');
    expect(await code(envelopes.delete(label))).toBe('refused');
  }
  const body = Buffer.alloc(envelopeLimits.bodyBytes + 3).toString('base64url');
  expect(await code(envelopes.put('a', { base: 0, body }))).toBe('too_large');
  expect(one.calls.length).toBe(before);
});

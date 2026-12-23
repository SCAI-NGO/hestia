// SPDX-License-Identifier: Apache-2.0
import { beforeEach, expect, test } from 'vitest';
import { type FakeDevice, FakeServer } from '../testing.ts';
import { offerDeviceCode, proofOf } from './vault.ts';

let server: FakeServer;
let one: FakeDevice;
let two: FakeDevice;
beforeEach(async () => {
  server = new FakeServer();
  one = await server.device();
  two = await server.device('none');
});
const proof = { passphrase: 'synthetic passphrase' };

test('a second device joins with the code, and the first hears of it', async () => {
  const offer = await offerDeviceCode(one, proof, { everyMs: 1 });
  await two.vault.join(offer.code, 'another passphrase');
  expect(await offer.ended).toBe('used');
  expect(await two.vault.state()).toBe('unlocked');
});

test('a code that is taken back works no more', async () => {
  const closing = new AbortController();
  const offer = await offerDeviceCode(one, proof, { everyMs: 1, signal: closing.signal });
  closing.abort();
  expect(await offer.ended).toBe('cancelled');
  await expect(two.vault.join(offer.code, 'another passphrase')).rejects.toThrow();
});

test('a code runs out', async () => {
  const offer = await offerDeviceCode(one, proof, { everyMs: 1, now: () => Date.now() + 700_000 });
  expect(await offer.ended).toBe('expired');
});

test('a lost connection does not end the waiting', async () => {
  const offer = await offerDeviceCode(one, proof, {
    everyMs: 1,
    used: (() => {
      let calls = 0;
      return async () => {
        if (calls++ === 0) throw new Error('unreachable');
        return true;
      };
    })(),
  });
  expect(await offer.ended).toBe('used');
});

test('without a passphrase the passkey has to prove who is there', () => {
  expect(proofOf('abc')).toEqual({ passphrase: 'abc' });
  expect(proofOf('')).toEqual({ passkey: true });
});

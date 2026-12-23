// SPDX-License-Identifier: Apache-2.0

// Everything of link.test.ts once more, with the encryption in a worker.
import { afterAll, expect, test } from 'bun:test';
import { throughWorker } from './device.ts';

const worker = new Worker(new URL('./worker.ts', import.meta.url));
let asked = 0;
throughWorker(() => {
  asked++;
  return worker;
});
afterAll(() => {
  throughWorker(undefined);
  worker.terminate();
});
await import('./link.test.ts?in-a-worker' as string);

test('the worker was asked', () => {
  expect(asked).toBeGreaterThan(20);
});

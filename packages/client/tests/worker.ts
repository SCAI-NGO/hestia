// SPDX-License-Identifier: Apache-2.0

// The worker of an app, for tests: Noise, and a word of its own, as the app may use it for other things too.
import { serveNoise } from '../src/noise-worker.ts';

declare const self: EventTarget & { postMessage(message: unknown): void };

serveNoise();
self.addEventListener('message', (event) => {
  const { data } = event as MessageEvent;
  if (data === 'hello') self.postMessage('hello yourself');
});

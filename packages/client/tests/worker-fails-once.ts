// SPDX-License-Identifier: Apache-2.0

// A worker with too little memory for its first try.
import { serveNoise } from '../src/noise-worker.ts';

const { instantiate } = WebAssembly;
WebAssembly.instantiate = (() => {
  WebAssembly.instantiate = instantiate;
  return Promise.reject(new RangeError('synthetic: out of memory'));
}) as unknown as typeof instantiate;
serveNoise();

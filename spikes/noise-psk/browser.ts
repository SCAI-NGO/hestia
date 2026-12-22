// SPDX-License-Identifier: Apache-2.0
import { suite } from './suite.ts';
globalThis.suite = async () => {
  globalThis.noiseCBinary = await (await fetch('/noise-c.wasm')).arrayBuffer();
  return suite(await (await fetch('/snow.wasm')).arrayBuffer());
};

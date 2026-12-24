// SPDX-License-Identifier: Apache-2.0
import init, { Handshake as Snow } from './bindings.js';
import type { Handshake, Noise } from './index.ts';
import { wasm } from './module.ts';

/** In one piece with the module, for a worker: a bundler that makes a single file of it cannot split it. */
export async function load(): Promise<Noise> {
  await init({ module_or_path: Uint8Array.from(atob(wasm), (char) => char.charCodeAt(0)) });

  const start = (initiator: boolean, key: Uint8Array, prologue: Uint8Array): Handshake => {
    const snow = new Snow(initiator, key, prologue);
    return {
      write: () => snow.write(new Uint8Array()),
      read: (message) => void snow.read(message),
      free: () => snow.free(),
      finish() {
        const transport = snow.into_transport();
        return {
          seal: (plain) => transport.write(plain),
          open: (sealed) => transport.read(sealed),
          free: () => transport.free(),
        };
      },
    };
  };
  return {
    initiator: (key, prologue) => start(true, key, prologue),
    responder: (key, prologue) => start(false, key, prologue),
  };
}

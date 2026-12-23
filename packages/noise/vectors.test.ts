// SPDX-License-Identifier: Apache-2.0
// The published test vectors, against the build that lets them choose the fresh keys. build.sh makes it; CI runs both.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import published from './src/vectors.json';

const folder = join(import.meta.dir, 'vectors');
const wasm = Bun.file(join(folder, 'hestia_noise_bg.wasm'));
const built = await wasm.exists();
const bytes = (hex: string) => Uint8Array.fromHex(hex);

test.skipIf(!built)('says exactly what the published vectors say', async () => {
  const { default: init, Handshake } = await import(join(folder, 'hestia_noise.js'));
  await init({ module_or_path: await wasm.arrayBuffer() });
  expect(published.vectors).toHaveLength(1);
  for (const v of published.vectors) {
    const side = (initiator: boolean, psk: string, prologue: string, ephemeral: string) =>
      Handshake.fixed(initiator, bytes(psk), bytes(prologue), bytes(ephemeral));
    const app = side(true, v.init_psks[0] ?? '', v.init_prologue, v.init_ephemeral);
    const home = side(false, v.resp_psks[0] ?? '', v.resp_prologue, v.resp_ephemeral);
    let sides = [app, home];
    for (const [index, { payload, ciphertext }] of v.messages.entries()) {
      if (index === 2) sides = [app.into_transport(), home.into_transport()];
      const [from, to] = index % 2 === 0 ? sides : sides.toReversed();
      expect(from.write(bytes(payload)).toHex()).toBe(ciphertext);
      expect(to.read(bytes(ciphertext)).toHex()).toBe(payload);
    }
  }
});

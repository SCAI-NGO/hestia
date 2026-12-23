// SPDX-License-Identifier: Apache-2.0
// Puts what wasm-bindgen made into files of ours, the module itself as text: then every bundler can carry it, and no
// app has to serve a file for it.
import { join } from 'node:path';

const [from = '', to = ''] = process.argv.slice(2);
const read = (name: string) => Bun.file(join(from, name));
const note =
  '// SPDX-License-Identifier: Apache-2.0\n// Made by build.sh from rust/. Do not edit.\n';

const wasm = Buffer.from(await read('hestia_noise_bg.wasm').arrayBuffer()).toString('base64');
await Bun.write(join(to, 'module.ts'), `${note}export const wasm =\n  '${wasm}';\n`);
await Bun.write(join(to, 'bindings.js'), note + (await read('hestia_noise.js').text()));
await Bun.write(join(to, 'bindings.d.ts'), note + (await read('hestia_noise.d.ts').text()));

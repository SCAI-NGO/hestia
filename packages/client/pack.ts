// SPDX-License-Identifier: Apache-2.0

// Makes one file that an app in another repository can install: `pnpm --filter hestia-client pack-file`. JavaScript and
// types, with the packages of this repository it uses inside, since none of them is on npm. VERSION names a release.
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { $ } from 'bun';
import client from './package.json';

const root = join(import.meta.dir, '../..');
const out = join(import.meta.dir, 'dist');
const parts = ['client', 'vault', 'protocol', 'noise'];
const version =
  process.env.VERSION || `${(await Bun.file(join(root, 'version.txt')).text()).trim()}-source`;

await rm(out, { recursive: true, force: true });
await mkdir(out);

// What is on npm stays a dependency, so that an app has it once and can update it.
const own = (name: string) => name.startsWith('hestia-');
const dependencies: Record<string, string> = {};
for (const part of parts) {
  const { dependencies: needs = {} } = await Bun.file(
    join(root, 'packages', part, 'package.json'),
  ).json();
  for (const [name, wanted] of Object.entries<string>(needs)) {
    if (!own(name)) dependencies[name] = wanted;
  }
}

const built = await Bun.build({
  entrypoints: ['src/index.ts', 'src/noise-worker.ts'].map((file) => join(import.meta.dir, file)),
  outdir: out,
  target: 'browser',
  format: 'esm',
  // So that the encryption of home links is loaded only by whoever uses one.
  splitting: true,
  external: Object.keys(dependencies),
  banner: '// SPDX-License-Identifier: Apache-2.0',
});
if (!built.success) throw new AggregateError(built.logs, 'The build failed.');

// The types stay in files of their own, and find each other by path instead of by name.
await $`pnpm exec tsc -p tsconfig.types.json --outDir ${join(out, 'types')}`.cwd(import.meta.dir);
/** From a file in a package's `src` to where all packages lie. */
const up = (name: string) => '../'.repeat(name.split(sep).length + 1);
for (const part of parts) {
  const folder = join(out, 'types', part, 'src');
  for (const name of await readdir(folder, { recursive: true })) {
    if (!name.endsWith('.d.ts')) continue;
    const file = Bun.file(join(folder, name));
    const text = (await file.text())
      .replace(/(['"])hestia-noise\/load\1/g, `'${up(name)}noise/src/load.js'`)
      .replace(/(['"])hestia-(vault|protocol|noise)\1/g, `'${up(name)}$2/src/index.js'`)
      .replace(/(['"])(\.\.?\/[^'"]+)\.ts\1/g, "'$2.js'");
    await file.write(text);
  }
}

await cp(join(import.meta.dir, 'LICENSE'), join(out, 'LICENSE'));
// Its links lead into the repository, which the file is no longer in.
const pages = 'https://github.com/SCAI-NGO/hestia/blob/master';
const readme = (await Bun.file(join(import.meta.dir, 'README.md')).text())
  .replaceAll('](../../', `](${pages}/`)
  .replaceAll('](../', `](${pages}/packages/`);
await Bun.write(join(out, 'README.md'), readme);
await Bun.write(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: client.name,
      version,
      description: client.description,
      license: client.license,
      type: 'module',
      exports: {
        '.': { types: './types/client/src/index.d.ts', default: './index.js' },
        './noise-worker': {
          types: './types/client/src/noise-worker.d.ts',
          default: './noise-worker.js',
        },
      },
      sideEffects: false,
      dependencies,
    },
    null,
    2,
  ),
);
await $`npm pack --silent --pack-destination ${out} ${out}`;

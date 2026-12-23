// SPDX-License-Identifier: AGPL-3.0-only

// Makes one file that runs without Docker and without Bun: `pnpm --filter hestia-sidecar compile`, after `pnpm build`.
// The pages are inside.
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const pages = join(import.meta.dir, 'web/dist');
const out = join(import.meta.dir, 'dist');
await mkdir(out, { recursive: true });

const files = (await readdir(pages, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(pages.length + 1));
const start = join(out, 'start.ts');
await Bun.write(
  start,
  [
    // What makes the certificate needs it before anything else, and bundling changes the order.
    "import 'reflect-metadata';",
    "import { inside } from '../src/files.ts';",
    ...files.map(
      (path, i) =>
        `import f${i} from ${JSON.stringify(`../web/dist/${path}`)} with { type: 'file' };`,
    ),
    ...files.map((path, i) => `inside.set(${JSON.stringify(path)}, f${i} as unknown as string);`),
    "await import('../src/main.ts');",
  ].join('\n'),
);

for (const arch of ['x64', 'arm64'] as const) {
  const built = await Bun.build({
    entrypoints: [start],
    compile: { target: `bun-linux-${arch}`, outfile: join(out, `hestia-sidecar-linux-${arch}`) },
    minify: { whitespace: true, syntax: true },
  });
  if (!built.success) throw new AggregateError(built.logs, 'The build failed.');
}

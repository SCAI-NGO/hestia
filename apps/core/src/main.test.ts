// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What `main.ts` says first when it starts on `dir`, and then whatever `look` finds. */
async function started<T>(look: (dir: string, output: string) => T, ...options: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'hestia-main-'));
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);
  const command = ['bun', ...options, join(import.meta.dir, 'main.ts')].join(' ');
  const server = Bun.spawn(['sh', '-c', `umask 022; exec ${command}`], {
    env: {
      PATH: process.env.PATH,
      HESTIA_PUBLIC_URL: `http://localhost:${port}`,
      HESTIA_PORT: String(port),
      HESTIA_DATA_DIR: dir,
    },
    stdout: 'pipe',
  });
  try {
    // Its first words come after the databases are open.
    const { value } = await server.stdout.getReader().read();
    return look(dir, new TextDecoder().decode(value));
  } finally {
    server.kill();
    await server.exited;
    rmSync(dir, { recursive: true, force: true });
  }
}

// SQLite gives its files whatever the umask allows, and they hold login and signing keys.
test('only the owner can read what the server writes', () =>
  started((dir) => {
    const files = readdirSync(dir);
    expect(files).toContain('control.sqlite');
    for (const file of files) expect(statSync(join(dir, file)).mode & 0o077).toBe(0);
  }));

// Read, not waited for: tools/compose-check.sh lets an upload pause for longer than Bun's ten seconds.
test('a connection may be silent for as long as the SDK waits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hestia-preload-'));
  const preload = join(dir, 'preload.ts');
  writeFileSync(
    preload,
    "const { serve } = Bun; Bun.serve = (o) => (console.log('idle', o.idleTimeout), serve(o));",
  );
  try {
    await started((_, output) => expect(output).toStartWith('idle 120\n'), '--preload', preload);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

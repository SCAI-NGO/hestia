// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// SQLite gives its files whatever the umask allows, and they hold login and signing keys.
test('only the owner can read what the server writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hestia-main-'));
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);
  const server = Bun.spawn(
    ['sh', '-c', `umask 022; exec bun ${join(import.meta.dir, 'main.ts')}`],
    {
      env: {
        PATH: process.env.PATH,
        HESTIA_PUBLIC_URL: `http://localhost:${port}`,
        HESTIA_PORT: String(port),
        HESTIA_DATA_DIR: dir,
      },
      stdout: 'pipe',
    },
  );
  try {
    // Its first words come after the databases are open.
    await server.stdout.getReader().read();
    const files = readdirSync(dir);
    expect(files).toContain('control.sqlite');
    for (const file of files) expect(statSync(join(dir, file)).mode & 0o077).toBe(0);
  } finally {
    server.kill();
    await server.exited;
    rmSync(dir, { recursive: true, force: true });
  }
});

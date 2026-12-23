// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What `main.ts` says first when it starts on `dir`, and then whatever `look` finds. */
async function started<T>(
  look: (dir: string, output: string, server: Bun.Subprocess, port: number) => T,
  ...options: string[]
) {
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
    return await look(dir, new TextDecoder().decode(value), server, port as number);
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

// Docker kills a container ten seconds after it has asked it to stop.
test(
  'a request that is never finished does not keep the server from stopping cleanly',
  () =>
    started(async (dir, _, server, port) => {
      const socket = connect(port, 'localhost');
      socket.on('error', () => {});
      try {
        // The answer to the first request shows that the second, sent with it, has arrived as well.
        const answered = once(socket, 'data');
        const head = `Host: localhost:${port}\r\n`;
        socket.write(
          `GET /healthz HTTP/1.1\r\n${head}\r\n` +
            `POST /auth/login/start HTTP/1.1\r\n${head}Origin: http://localhost:${port}\r\nContent-Length: 99\r\n\r\n{`,
        );
        await answered;
        server.kill('SIGTERM');
        expect(await Promise.race([server.exited, Bun.sleep(7000)])).toBe(0);
        // SQLite removes its log when the last connection is closed properly.
        expect(readdirSync(dir)).not.toContain('control.sqlite-wal');
      } finally {
        socket.destroy();
        server.kill('SIGKILL');
      }
    }),
  9000,
);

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

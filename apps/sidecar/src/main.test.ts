// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { passHeader, type SignedIn } from './wire.ts';

let folder: string;
let program: ReturnType<typeof start> | undefined;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
});
afterEach(async () => {
  program?.child.kill('SIGKILL');
  await program?.child.exited;
  rmSync(folder, { recursive: true });
});

function start(env: Record<string, string> = {}) {
  const child = Bun.spawn(['bun', join(import.meta.dir, 'main.ts')], {
    env: {
      PATH: process.env.PATH ?? '',
      HESTIA_SIDECAR_DATA: join(folder, 'data'),
      HESTIA_SIDECAR_HTTPS: '127.0.0.1:0',
      HESTIA_SIDECAR_HTTP: '127.0.0.1:0',
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  let log = '';
  const listen = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) log += new TextDecoder().decode(chunk);
  };
  const heard = Promise.all([listen(child.stdout), listen(child.stderr)]);
  const find = async (pattern: RegExp) => {
    for (let i = 0; i < 200; i++) {
      const found = pattern.exec(log);
      if (found) return found[1] ?? found[0];
      await Bun.sleep(50);
    }
    throw new Error(`not in the log: ${pattern}\n${log}`);
  };
  return { child, find, heard, log: () => log };
}

const fingerprintAt = (port: number) =>
  new Promise<string>((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      resolve(socket.getPeerCertificate().fingerprint256);
      socket.end();
    });
    socket.on('error', reject);
  });

test('starts, says how to reach it, and ends when asked', async () => {
  program = start();
  const https = Number(await program.find(/https:\/\/localhost:(\d+)/));
  const http = Number(await program.find(/http:\/\/localhost:(\d+)/));
  const fingerprint = await program.find(/((?:[0-9A-F]{2}:){31}[0-9A-F]{2})/);
  const code = await program.find(/Setup code: (\S+)/);
  expect(await fingerprintAt(https)).toBe(fingerprint);

  const answer = await fetch(`http://localhost:${http}/api/setup`, {
    method: 'POST',
    headers: { Origin: `http://localhost:${http}` },
    body: JSON.stringify({ code, password: 'synthetic correct horse' }),
  });
  expect(answer.status).toBe(200);
  const { pass } = (await answer.json()) as SignedIn;
  const cookie = answer.headers.get('Set-Cookie')?.split(';')[0] ?? '';
  const overview = await fetch(`http://localhost:${http}/api/overview`, {
    headers: { Cookie: cookie, [passHeader]: pass },
  });
  expect(await overview.json()).toMatchObject({ line: 'none', fingerprint });

  program.child.kill('SIGTERM');
  expect(await program.child.exited).toBe(0);
  const first = program.log();

  program = start();
  await program.find(/https:\/\/localhost/);
  await program.find(/((?:[0-9A-F]{2}:){31})/);
  expect(program.log()).toContain(fingerprint);
  expect(program.log()).not.toContain('Setup code');
  expect(first + program.log()).not.toContain('synthetic correct horse');
}, 20_000);

test('says in one line what is wrong with its settings', async () => {
  const config = join(folder, 'services.yaml');
  writeFileSync(config, 'services: [{ name: Models, address: nonsense }]');
  for (const [env, says] of [
    [{ HESTIA_SIDECAR_PLAIN_HTTP: 'maybe' }, 'HESTIA_SIDECAR_PLAIN_HTTP'],
    [{ HESTIA_SIDECAR_CONFIG: config }, 'Models'],
    [{ HESTIA_SIDECAR_CERT_FILE: '/none', HESTIA_SIDECAR_KEY_FILE: '/none' }, '/none'],
  ] as const) {
    program = start(env as Record<string, string>);
    expect(await program.child.exited).toBe(1);
    await program.heard;
    expect(program.log()).toContain(says);
    expect(program.log().trim().split('\n')).toHaveLength(1);
  }
}, 20_000);

// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { certificateFor } from './certificate.ts';

const day = 24 * 60 * 60_000;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
});
afterEach(() => {
  setSystemTime();
  rmSync(folder, { recursive: true });
});

test('makes one, and keeps it', async () => {
  const made = await certificateFor(folder, {
    names: ['cellar.example', '192.168.1.5', 'fd00::5'],
  });
  const read = new X509Certificate(made.cert);
  expect(read.publicKey.asymmetricKeyDetails?.namedCurve).toBe('secp384r1');
  expect(read.ca).toBe(false);
  const lasts = Date.parse(read.validTo) - Date.parse(read.validFrom);
  expect(Math.round(lasts / day)).toBe(825);
  for (const name of ['localhost', hostname(), 'cellar.example']) {
    expect(read.checkHost(name)).toBe(name);
  }
  for (const address of ['127.0.0.1', '::1', '192.168.1.5', 'fd00::5']) {
    expect(read.checkIP(address)).toBe(address);
  }
  expect(await certificateFor(folder, { names: ['cellar.example'] })).toEqual(made);
});

test('only its own user can read the key', async () => {
  await certificateFor(folder, { names: [] });
  expect(statSync(join(folder, 'certificate.key')).mode & 0o777).toBe(0o600);
});

test('makes another for a new name', async () => {
  const made = await certificateFor(folder, { names: [] });
  const again = await certificateFor(folder, { names: ['Cellar.Example'] });
  expect(again.fingerprint).not.toBe(made.fingerprint);
  expect(await certificateFor(folder, { names: ['cellar.example'] })).toEqual(again);
});

test('makes another thirty days before the end', async () => {
  const made = await certificateFor(folder, { names: [] });
  setSystemTime(Date.now() + 793 * day);
  expect(await certificateFor(folder, { names: [] })).toEqual(made);
  setSystemTime(Date.now() + 2 * day);
  const next = await certificateFor(folder, { names: [] });
  expect(next.fingerprint).not.toBe(made.fingerprint);
});

test('makes another if the kept one is damaged', async () => {
  await certificateFor(folder, { names: [] });
  writeFileSync(join(folder, 'certificate.pem'), 'synthetic nonsense');
  expect((await certificateFor(folder, { names: [] })).cert).toContain('BEGIN CERTIFICATE');
});

test("takes one's own instead", async () => {
  const own = await certificateFor(folder, { names: ['own.example'] });
  const files = { cert: join(folder, 'certificate.pem'), key: join(folder, 'certificate.key') };
  const elsewhere = join(folder, 'data');
  expect(await certificateFor(elsewhere, { names: ['other'], own: files })).toEqual(own);
});

test("says which of one's own files cannot be used", async () => {
  const own = { cert: join(folder, 'missing.pem'), key: join(folder, 'missing.key') };
  expect(certificateFor(folder, { names: [], own })).rejects.toThrow('missing.pem');
  await certificateFor(folder, { names: [] });
  const key = readFileSync(join(folder, 'certificate.key'));
  await certificateFor(folder, { names: ['another'] });
  writeFileSync(own.key, key);
  const mixed = { ...own, cert: join(folder, 'certificate.pem') };
  expect(certificateFor(folder, { names: [], own: mixed })).rejects.toThrow('do not belong');
});

test('the fingerprint is that of what is served', async () => {
  const { cert, key, fingerprint } = await certificateFor(folder, { names: [] });
  const server = Bun.serve({ port: 0, tls: { cert, key }, fetch: () => new Response('here') });
  const served = await new Promise<string>((resolve, reject) => {
    const socket = tls.connect(
      { host: '127.0.0.1', port: server.port, ca: cert, servername: 'localhost' },
      () => {
        resolve(socket.getPeerCertificate().fingerprint256);
        socket.end();
      },
    );
    socket.on('error', reject);
  });
  await server.stop(true);
  expect(served).toBe(fingerprint);
});

// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openControl } from '../db/control.ts';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { cookieFrom, TestServer } from '../testing.ts';
import { backUp, removeLeftovers } from './backup.ts';
import { refuseHalfRestored, restore } from './restore.ts';
import { ending, entriesOf, entry } from './tar.ts';
import { readBackup, verify } from './verify.ts';

/** In pieces of uneven size, as a pipe gives them. */
async function* pieces(bytes: Uint8Array, size = 1000) {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

async function gathered(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const all: Uint8Array[] = [];
  for await (const piece of source) all.push(piece);
  return Buffer.concat(all);
}

const file = (name: string, content: Uint8Array) =>
  gathered(entry(name, content.length, [content], 0));

describe('the archive', () => {
  test('gives back what was put in, and any tar can read it', async () => {
    const contents = { empty: Buffer.alloc(0), 'a/b': randomBytes(1300), full: randomBytes(1024) };
    const parts = await Promise.all(
      Object.entries(contents).map(([name, content]) => file(name, content)),
    );
    const archive = Buffer.concat([...parts, ending]);
    const found: Record<string, Buffer> = {};
    for await (const { name, content } of entriesOf(pieces(archive))) {
      found[name] = await gathered(content);
    }
    expect(found).toEqual(contents);

    const dir = mkdtempSync(join(tmpdir(), 'hestia-tar-'));
    try {
      expect(Bun.spawnSync(['tar', '-x', '-C', dir], { stdin: archive }).success).toBe(true);
      expect(readFileSync(join(dir, 'a/b'))).toEqual(contents['a/b']);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test('holds the size of a file beyond 8 GiB', async () => {
    const size = 9 * 1024 ** 3;
    const { value: header } = await entry('large', size, [], 0).next();
    const { value: read } = await entriesOf(pieces(header as Uint8Array)).next();
    expect(read.size).toBe(size);
  });

  test('refuses links and noise', async () => {
    const read = async (bytes: Uint8Array) => {
      for await (const { content } of entriesOf(pieces(bytes))) await gathered(content);
    };
    expect(read(randomBytes(1024))).rejects.toThrow('not a backup');
    const dir = mkdtempSync(join(tmpdir(), 'hestia-tar-'));
    try {
      Bun.spawnSync(['ln', '-s', '/etc/passwd', join(dir, 'x')]);
      const { stdout } = Bun.spawnSync(['tar', '--format=ustar', '-c', '-C', dir, 'x']);
      expect(read(stdout)).rejects.toThrow('other than files');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

const blobId = Buffer.alloc(16, 7).toString('base64url');
const bytes = randomBytes(5000);

let server: TestServer;
let cookie: string;
let token: string;
let space: string;
let target: string;
beforeEach(async () => {
  server = new TestServer();
  target = mkdtempSync(join(tmpdir(), 'hestia-restored-'));
  cookie = await signedIn(server);
  const app = await TestApp.register(server, appOrigin, 'example.notes', 'records blobs');
  ({ access_token: token, space } = await app.connect(cookie));
  await put('first');
  await api('POST', '/blobs', JSON.stringify({ id: blobId, size: bytes.length }));
  await api('PATCH', `/blobs/${blobId}`, bytes, { 'Upload-Offset': '0' });
  const sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('base64url');
  expect((await api('POST', `/blobs/${blobId}/commit`, JSON.stringify({ sha256 }))).status).toBe(
    200,
  );
});
afterEach(() => {
  server.stop();
  rmSync(target, { recursive: true, force: true });
});

const api = (method: string, path: string, body?: string | Uint8Array, headers = {}) =>
  server.request(`/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Origin: appOrigin, ...headers },
    ...(body !== undefined && { body: typeof body === 'string' ? body : new Uint8Array(body) }),
  });

async function put(text: string) {
  const [id, body] = [Buffer.alloc(16, text), Buffer.from(text)].map((b) =>
    b.toString('base64url'),
  );
  const item = { collection: id, id, base: 0, rev: 1, deleted: false, envelope: 1, body };
  const answer = await api('POST', '/records/batch', JSON.stringify({ items: [item] }));
  expect(answer.status).toBe(200);
}

async function made(dataDir = server.dir) {
  const all: Uint8Array[] = [];
  const backup = await backUp({
    dataDir,
    version: '9.9.9',
    now: () => server.time,
    write: (piece) => all.push(Uint8Array.from(piece)),
  });
  return { ...backup, archive: Buffer.concat(all) };
}

const bringBack = (archive: Uint8Array, replace = false, dataDir = target) =>
  restore({ dataDir, source: pieces(archive, 4096), replace, now: () => server.time });

const orgIn = (dir: string) => join(dir, 'orgs', readdirSync(join(dir, 'orgs'))[0] ?? '');
function look<T>(path: string, sql: string): T {
  const db = new Database(path, { readonly: true });
  try {
    return db.query(sql).get() as T;
  } finally {
    db.close();
  }
}
const epochIn = (dir: string) =>
  look<{ epoch: string }>(join(orgIn(dir), 'data.sqlite'), 'SELECT epoch FROM meta').epoch;

describe('a backup', () => {
  test('is made beside the running server, and leaves nothing behind', async () => {
    const { archive, manifest, damaged } = await made();
    expect(damaged).toBe(0);
    expect(manifest).toMatchObject({ format: 'hestia-backup', version: 1, hestia: '9.9.9' });
    expect(manifest.files.map(({ name }) => name.replace(/orgs\/[^/]+/, 'orgs/…'))).toEqual([
      'orgs/…/data.sqlite',
      expect.stringMatching(/^orgs\/…\/blobs\/[\da-f]{32}\/(07){16}$/),
      'control.sqlite',
    ]);
    expect(await readBackup(pieces(archive))).toEqual(manifest);
    expect(readdirSync(server.dir).filter((name) => name.startsWith('.'))).toEqual([]);
    // The server goes on.
    await put('second');
  });

  test('does not hold what was deleted, nor an unfinished upload', async () => {
    await api(
      'POST',
      '/blobs',
      JSON.stringify({ id: Buffer.alloc(16).toString('base64url'), size: 9 }),
    );
    await api('DELETE', `/blobs/${blobId}`);
    const { manifest } = await made();
    expect(manifest.files.map(({ name }) => name.split('/').at(-1))).toEqual([
      'data.sqlite',
      'control.sqlite',
    ]);
  });

  test('is refused when cut off, changed or not ours', async () => {
    const { archive } = await made();
    for (const length of [0, 700, archive.length - 3000]) {
      expect(readBackup(pieces(archive.subarray(0, length)))).rejects.toThrow('cut off');
    }
    const changed = Buffer.from(archive);
    changed[600] = (changed[600] ?? 0) ^ 1;
    expect(readBackup(pieces(changed))).rejects.toThrow('damaged');
    for (const name of ['../outside', '/etc/passwd', 'orgs/../../x/data.sqlite', 'note.txt']) {
      const strange = Buffer.concat([await file(name, bytes), ending]);
      expect(bringBack(strange)).rejects.toThrow('not a backup of Hestia');
    }
    expect(existsSync(join(target, '..', 'outside'))).toBe(false);
  });

  test('says how many files were damaged before', async () => {
    const [folder = ''] = readdirSync(join(orgIn(server.dir), 'blobs'));
    const path = join(orgIn(server.dir), 'blobs', folder, '07'.repeat(16));
    writeFileSync(path, randomBytes(bytes.length));
    const { archive, damaged } = await made();
    expect(damaged).toBe(1);
    expect((await verify(server.dir)).problems).toEqual([expect.stringContaining('is damaged')]);
    // What is left is worth having all the same.
    expect((await bringBack(archive)).problems).toEqual([expect.stringContaining('is damaged')]);
    rmSync(path);
    expect((await verify(server.dir)).problems).toEqual([expect.stringContaining('is missing')]);
    expect(made()).rejects.toThrow('disappearing');
  });
});

describe('restoring', () => {
  test('brings everything back as a new beginning', async () => {
    const { archive } = await made();
    const { before, problems } = await bringBack(archive);
    expect(before).toBeUndefined();
    expect(problems).toEqual([]);
    expect(await verify(target)).toEqual({ databases: 2, files: 1, problems: [] });
    expect(readdirSync(target).sort()).toEqual(['control.sqlite', 'orgs']);
    // So that every device compares everything, and brings back what is missing here.
    expect(epochIn(target)).not.toBe(epochIn(server.dir));
    const data = join(orgIn(target), 'data.sqlite');
    expect(look<{ n: number }>(data, 'SELECT count(*) AS n FROM records').n).toBe(1);
    expect(statSync(data).mode & 0o077).toBe(0);
  });

  test('lets nobody in by what was true then, and passwords still work', async () => {
    const { archive } = await made();
    await bringBack(archive);
    const control = join(target, 'control.sqlite');
    const count = (what: string) =>
      look<{ n: number }>(control, `SELECT count(*) AS n FROM ${what}`).n;
    expect(count('grants')).toBe(1);
    for (const what of [
      'grants WHERE revoked_at IS NULL',
      'sessions',
      'codes',
      'refresh_tokens',
      'invitations',
    ]) {
      expect(count(what)).toBe(0);
    }
    const restored = new TestServer({ HESTIA_DATA_DIR: target });
    try {
      restored.time = server.time;
      expect((await restored.signIn()).status).toBe(204);
      const old = await restored.get('/api/v1/records', { Authorization: `Bearer ${token}` });
      expect(old.status).toBe(401);
    } finally {
      restored.stop();
    }
  });

  test('calls a space what it was called before, or every device would ask whose key it has', async () => {
    await bringBack((await made()).archive);
    const restored = new TestServer({ HESTIA_DATA_DIR: target });
    try {
      restored.time = server.time;
      const app = await TestApp.register(restored, appOrigin, 'example.notes', 'records blobs');
      const again = await app.connect(cookieFrom(await restored.signIn()));
      expect(again.space).toBe(space);
    } finally {
      restored.stop();
    }
  });

  test('does not touch a server in use, unless asked, and then keeps what was there', async () => {
    const { archive } = await made();
    expect(bringBack(archive, true, server.dir)).rejects.toThrow('server is running');
    await bringBack(archive);
    expect(bringBack(archive)).rejects.toThrow('--replace');
    const old = epochIn(target);
    const { before } = await bringBack(archive, true);
    expect(before).toStartWith(join(target, 'replaced-'));
    expect(epochIn(before ?? '')).toBe(old);
    expect(epochIn(target)).not.toBe(old);
    // Again within the same second.
    expect((await bringBack(archive, true)).before).toBe(`${before}-2`);
    expect(epochIn(before ?? '')).toBe(old);
  });

  test('takes the place of a server nobody has used yet', async () => {
    const { archive } = await made();
    openControl(target).close();
    expect((await bringBack(archive)).before).toBeUndefined();
    expect(readdirSync(target).sort()).toEqual(['control.sqlite', 'orgs']);
  });

  test('changes nothing when the backup is bad', async () => {
    const { archive } = await made();
    await bringBack(archive);
    const old = epochIn(target);
    await expect(bringBack(archive.subarray(0, 9000), true)).rejects.toThrow('cut off');
    expect(epochIn(target)).toBe(old);
    expect(() => refuseHalfRestored(target)).not.toThrow();
  });

  test('that broke off keeps the server from starting', () => {
    mkdirSync(join(target, '.restore'));
    expect(() => refuseHalfRestored(target)).toThrow('interrupted');
  });

  test('that broke off half way still does so after another try with a bad backup', async () => {
    const { archive } = await made();
    await bringBack(archive);
    // Killed while the folders change places: the files are gone, the accounts are still the old ones.
    renameSync(join(target, 'orgs'), join(target, 'elsewhere'));
    mkdirSync(join(target, '.restoring'));
    writeFileSync(join(target, '.restoring', 'control.sqlite'), 'the last copy, perhaps');
    await expect(bringBack(archive.subarray(0, 9000), true)).rejects.toThrow('cut off');
    expect(() => refuseHalfRestored(target)).toThrow('interrupted');
    expect(readdirSync(join(target, '.restoring'))).toEqual(['control.sqlite']);
    await bringBack(archive, true);
    expect(() => refuseHalfRestored(target)).not.toThrow();
    expect((await verify(target)).problems).toEqual([]);
  });

  test('takes the place of accounts that cannot be read, if asked, and keeps them', async () => {
    const { archive } = await made();
    await bringBack(archive);
    const control = join(target, 'control.sqlite');
    const noise = randomBytes(8192);
    writeFileSync(control, noise);
    await expect(bringBack(archive)).rejects.toThrow('cannot be read');
    const { before } = await bringBack(archive, true);
    expect(readFileSync(join(before ?? '', 'control.sqlite'))).toEqual(noise);
    expect((await verify(target)).problems).toEqual([]);
  });

  test('keeps the files of a server whose accounts are gone', async () => {
    const { archive } = await made();
    await bringBack(archive);
    const old = epochIn(target);
    rmSync(join(target, 'control.sqlite'));
    const { before } = await bringBack(archive);
    expect(epochIn(before ?? '')).toBe(old);
  });
});

test('what a killed backup has left goes', () => {
  mkdirSync(join(target, '.backup-0123456789ab'));
  removeLeftovers(target, 60_000);
  expect(readdirSync(target)).toHaveLength(1);
  removeLeftovers(target);
  expect(readdirSync(target)).toHaveLength(0);
});

test('the command line carries a server from one folder to another', async () => {
  const cli = async (dir: string, args: string[], stdin?: Uint8Array) => {
    const run = Bun.spawn(['bun', join(import.meta.dir, '../cli.ts'), ...args], {
      env: { ...process.env, HESTIA_PUBLIC_URL: 'http://localhost:3000', HESTIA_DATA_DIR: dir },
      stdin: stdin ?? 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, error] = await Promise.all([
      new Response(run.stdout).bytes(),
      new Response(run.stderr).text(),
    ]);
    return {
      out: Buffer.from(out),
      text: Buffer.from(out).toString(),
      error,
      code: await run.exited,
    };
  };
  const backup = await cli(server.dir, ['backup']);
  expect(backup.error).toStartWith('Backed up: 3 files');
  const said = "SELECT CAST(value AS TEXT) AS at FROM settings WHERE key = 'last_backup'";
  expect(Number(look<{ at: string }>(join(server.dir, 'control.sqlite'), said).at)).toBeGreaterThan(
    1.7e9,
  );
  expect((await cli(target, ['verify', '-'], backup.out)).text).toStartWith('The backup is whole');
  expect((await cli(target, ['restore'], backup.out)).text).toStartWith('Restored: 3 files');
  expect((await cli(target, ['verify'])).text).toBe(
    'Checked 2 databases and 1 files: 0 problems.\n',
  );
  expect((await cli(target, ['people'])).text).toBe('chris\tadmin\tactive\n');
  expect(await cli(target, ['restore'], backup.out)).toMatchObject({ code: 1 });
  expect((await cli(target, ['constructor'])).error).toStartWith('Usage');
}, 20_000);

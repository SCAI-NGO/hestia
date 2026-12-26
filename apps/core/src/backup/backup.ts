// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  linkSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import * as v from 'valibot';
import { blobFiles } from '../blobs/store.ts';
import { ending, entry } from './tar.ts';

/** What the last file of a backup says. It comes last, so an archive that has it is whole. */
export const Manifest = v.object({
  format: v.literal('hestia-backup'),
  version: v.literal(1),
  /** Which Hestia made it. */
  hestia: v.string(),
  /** In seconds since 1970. */
  at: v.number(),
  files: v.array(v.object({ name: v.string(), size: v.number(), sha256: v.string() })),
});
export type Manifest = v.InferOutput<typeof Manifest>;

export const manifestName = 'manifest.json';
/** The only names there are in a backup. None of them leads out of its folder. */
export const isName = (name: string) =>
  /^(control\.sqlite|orgs\/[\w-]{1,64}\/(data\.sqlite|blobs\/[\da-f]{32}\/[\da-f]{32}))$/.test(
    name,
  );

const staging = '.backup-';

/** Removes what a backup that was killed has left. For the start of the server, and before the next backup. */
export function removeLeftovers(dataDir: string, olderThanMs = 0): void {
  for (const name of readdirSync(dataDir)) {
    const path = join(dataDir, name);
    // The file system counts finer than our clock, and a new folder would seem to be from the future.
    const age = () => Date.now() - Math.floor(statSync(path).mtimeMs);
    if (name.startsWith(staging) && age() >= olderThanMs) {
      rmSync(path, { recursive: true, force: true });
    }
  }
}

export interface Backup {
  readonly manifest: Manifest;
  /** Files that are not what their checksum in the database says. They are in the backup as they are. */
  readonly damaged: number;
}

interface Options {
  readonly dataDir: string;
  readonly version: string;
  readonly now: () => number;
  /** Takes one piece after another, and may ask for time. */
  readonly write: (piece: Uint8Array) => unknown;
}

/** Writes everything the server keeps as one archive, while it goes on working. */
export async function backUp({ dataDir, version, now, write }: Options): Promise<Backup> {
  const seconds = Math.floor(now() / 1000);
  removeLeftovers(dataDir, 24 * 60 * 60_000);
  const folder = join(dataDir, staging + randomBytes(6).toString('hex'));
  mkdirSync(folder, { mode: 0o700 });
  try {
    const expected = collect(dataDir, folder);
    const files: Manifest['files'] = [];
    let damaged = 0;
    for (const { name, sha256 } of expected) {
      const path = join(folder, name);
      const { size } = statSync(path);
      const hasher = new Bun.CryptoHasher('sha256');
      for await (const piece of entry(name, size, hashing(createReadStream(path), hasher), seconds))
        await write(piece);
      const found = hasher.digest('hex');
      if (sha256 !== undefined && sha256 !== found) damaged++;
      files.push({ name, size, sha256: found });
    }
    const manifest: Manifest = {
      format: 'hestia-backup',
      version: 1,
      hestia: version,
      at: seconds,
      files,
    };
    const text = Buffer.from(`${JSON.stringify(manifest, null, 1)}\n`);
    for await (const piece of entry(manifestName, text.length, [text], seconds)) await write(piece);
    await write(ending);
    return { manifest, damaged };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function* hashing(content: AsyncIterable<Uint8Array>, hasher: Bun.CryptoHasher) {
  for await (const piece of content) {
    hasher.update(piece);
    yield piece;
  }
}

/** Puts together, in `folder`, what belongs together at one moment. */
function collect(dataDir: string, folder: string): { name: string; sha256?: string }[] {
  const all: { name: string; sha256?: string }[] = [];
  const orgs = join(dataDir, 'orgs');
  const organisations = readdirSync(dataDir).includes('orgs') ? readdirSync(orgs) : [];
  // Before the control database: whoever joins in between has an account and nothing stored yet. The other way round
  // there would be data of nobody.
  for (const org of organisations) {
    const name = join('orgs', org);
    // The files first and the database after them, since a file may go at any moment and never comes back.
    const from = join(orgs, org);
    const to = join(folder, name);
    mkdirSync(to, { recursive: true, mode: 0o700 });
    keepBlobs(from, to);
    let blobs: ReturnType<typeof blobFiles> = [];
    let isWhole = false;
    // Again if one came and went in between. Whoever does that all the time gets an error, not a backup with holes.
    for (let attempt = 0; attempt < 10 && !isWhole; attempt++) {
      rmSync(join(to, 'data.sqlite'), { force: true });
      snapshot(join(from, 'data.sqlite'), join(to, 'data.sqlite'));
      blobs = blobFiles(join(to, 'data.sqlite'));
      isWhole = blobs.every(({ file }) => keep(join(from, 'blobs', file), join(to, 'blobs', file)));
    }
    if (!isWhole) throw new Error('files keep disappearing while they are backed up');
    all.push({ name: `${name}/data.sqlite` });
    for (const { file, sha256 } of blobs) all.push({ name: `${name}/blobs/${file}`, sha256 });
  }
  snapshot(join(dataDir, 'control.sqlite'), join(folder, 'control.sqlite'));
  all.push({ name: 'control.sqlite' });
  return all;
}

/** SQLite's own copy of a database in use, without what was deleted in it. */
function snapshot(from: string, to: string): void {
  const db = new Database(from);
  try {
    db.run('PRAGMA busy_timeout = 5000');
    db.query('VACUUM INTO ?').run(to);
  } finally {
    db.close();
  }
  const copy = new Database(to, { readonly: true });
  try {
    if (!isSound(copy)) throw new Error('a database is damaged; `verify` says more');
  } finally {
    copy.close();
  }
}

export const isSound = (db: Database): boolean =>
  db.query<{ integrity_check: string }, []>('PRAGMA integrity_check(1)').get()?.integrity_check ===
  'ok';

function keepBlobs(from: string, to: string): void {
  if (!readdirSync(from).includes('blobs')) return;
  for (const folder of readdirSync(join(from, 'blobs'))) {
    for (const file of readdirSync(join(from, 'blobs', folder))) {
      keep(join(from, 'blobs', folder, file), join(to, 'blobs', folder, file));
    }
  }
}

/** Gives the file a second name, under which it stays when the server deletes it. False if it is gone. */
function keep(from: string, to: string): boolean {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  try {
    try {
      linkSync(from, to);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'EEXIST') return true;
      if (code === 'ENOENT') return false;
      // A file system without second names, such as that of some network drives.
      copyFileSync(from, to);
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

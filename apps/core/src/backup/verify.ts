// SPDX-License-Identifier: AGPL-3.0-only
import { Database } from 'bun:sqlite';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { blobFiles } from '../blobs/store.ts';
import { isName, isSound, Manifest, manifestName } from './backup.ts';
import { BadArchive, type Entry, entriesOf } from './tar.ts';

/**
 * Reads a backup to its end and checks every file against the list at its end. `take` gets each file's content, to put
 * it somewhere. Throws `BadArchive` if anything is missing, damaged or not known.
 */
export async function readBackup(
  source: AsyncIterable<Uint8Array>,
  take: (entry: Entry) => Promise<void> = drain,
): Promise<Manifest> {
  const found = new Map<string, string>();
  for await (const { name, size, content } of entriesOf(source)) {
    if (name === manifestName) {
      const manifest = await readManifest(content);
      const isWhole =
        manifest.files.length === found.size &&
        manifest.files.every((file) => found.get(file.name) === `${file.size} ${file.sha256}`);
      if (!isWhole || !found.has('control.sqlite')) throw damaged();
      return manifest;
    }
    if (!isName(name) || found.has(name)) {
      throw new BadArchive('This is not a backup of Hestia, or it was changed.');
    }
    const hasher = new Bun.CryptoHasher('sha256');
    await take({ name, size, content: hashed(content, hasher) });
    found.set(name, `${size} ${hasher.digest('hex')}`);
  }
  throw new BadArchive('The backup is cut off.');
}

const damaged = () => new BadArchive('The backup is damaged.');

async function drain({ content }: Entry): Promise<void> {
  for await (const _ of content);
}

async function* hashed(content: AsyncIterable<Uint8Array>, hasher: Bun.CryptoHasher) {
  for await (const piece of content) {
    hasher.update(piece);
    yield piece;
  }
}

async function readManifest(content: AsyncIterable<Uint8Array>): Promise<Manifest> {
  const parts: Uint8Array[] = [];
  for await (const part of content) parts.push(part);
  try {
    return v.parse(Manifest, JSON.parse(Buffer.concat(parts).toString()));
  } catch {
    throw new BadArchive('This backup was made by a newer version of Hestia, or it is damaged.');
  }
}

export interface Found {
  readonly databases: number;
  readonly files: number;
  /** For the operator: what is wrong and where. */
  readonly problems: string[];
}

/** Checks a data folder: that its databases are sound, and that every file is there and unchanged. */
export async function verify(dataDir: string): Promise<Found> {
  const problems: string[] = [];
  let [databases, files] = [0, 0];
  const isGood = (name: string) => {
    databases++;
    const db = new Database(join(dataDir, name));
    try {
      if (isSound(db)) return true;
    } catch {
      // So damaged that SQLite does not even open it.
    } finally {
      db.close();
    }
    problems.push(`${name} is damaged`);
    return false;
  };
  isGood('control.sqlite');
  const orgs = join(dataDir, 'orgs');
  for (const org of existsSync(orgs) ? readdirSync(orgs) : []) {
    if (!isGood(join('orgs', org, 'data.sqlite'))) continue;
    for (const { file, size, sha256 } of blobFiles(join(orgs, org, 'data.sqlite'))) {
      files++;
      const name = join('orgs', org, 'blobs', file);
      const path = join(dataDir, name);
      if (!existsSync(path)) {
        // On a running server it may have been deleted since.
        const now = blobFiles(join(orgs, org, 'data.sqlite'));
        if (now.some((other) => other.file === file)) problems.push(`${name} is missing`);
      } else if (statSync(path).size !== size || (await sha256Of(path)) !== sha256) {
        problems.push(`${name} is damaged`);
      }
    }
  }
  return { databases, files, problems };
}

async function sha256Of(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256');
  for await (const piece of createReadStream(path)) hasher.update(piece);
  return hasher.digest('hex');
}

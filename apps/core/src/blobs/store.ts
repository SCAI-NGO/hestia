// SPDX-License-Identifier: AGPL-3.0-only

// Blobs are files, since SQLite would copy each of them several times: once into its log and once into the database.
// The rows say what there is. A file without a row counts for nothing and goes at the next start.
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { constants, readdirSync, rmSync } from 'node:fs';
import { type FileHandle, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type BlobInfo, type BlobsResponse, pageBlobs } from 'hestia-protocol';
import type { TenantPool } from '../db/pool.ts';
import { ApiError, diskFull } from '../http/errors.ts';
import { epochOf } from '../records/store.ts';
import { endless, type Room, withRoom } from '../storage/room.ts';

/** Whose blobs: always from the token. */
export interface BlobScope {
  readonly orgId: string;
  readonly space: string;
  readonly domain: string;
}

const dayMs = 86_400_000;
const where = 'WHERE space = ? AND domain = ?';

interface BlobRow {
  readonly size: number;
  readonly day: number;
  readonly sha256: Uint8Array;
}

export class BlobStore {
  readonly #dataDir: string;
  readonly #tenants: TenantPool;
  readonly #now: () => number;
  /** The last piece of work on each file, so that two requests for one blob take turns. */
  readonly #turns = new Map<string, Promise<unknown>>();

  constructor(dataDir: string, tenants: TenantPool, now: () => number = Date.now) {
    this.#dataDir = dataDir;
    this.#tenants = tenants;
    this.#now = now;
  }

  /** Starts an upload, or says how far it is. */
  start(scope: BlobScope, id: string, size: number, room: Room = endless): Promise<number> {
    return this.#inTurn(scope, id, async () => {
      this.endOldUploads(scope.orgId);
      const found = this.#use(scope, (db, of) => {
        if (blobRow(db, of, id)) return 'complete';
        return db
          .transaction(() => {
            // All of it at once, so that nobody sends for an hour what will not fit in the end.
            withRoom(db, scope.space, room, () =>
              db
                .query('INSERT INTO uploads VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
                .run(...of, raw(id), size, this.#now()),
            );
            return uploadSize(db, of, id);
          })
          .immediate();
      });
      if (found !== size) {
        throw new ApiError(409, 'blob_exists', 'There is a blob with this ID already.');
      }
      return this.#received(scope, id);
    });
  }

  /** Adds a part, which must begin where the bytes received so far end. */
  add(
    scope: BlobScope,
    id: string,
    offset: number,
    part: Uint8Array,
    room: Room = endless,
  ): Promise<number> {
    return this.#inTurn(scope, id, async () => {
      const size = this.#use(scope, (db, of) => uploadSize(db, of, id));
      if (size === null) throw noUpload();
      const received = await this.#received(scope, id);
      if (offset !== received) {
        throw new ApiError(409, 'wrong_offset', `The next part begins at byte ${received}.`);
      }
      if (offset + part.length > size) {
        throw new ApiError(413, 'too_large', 'This is more than the upload was announced with.');
      }
      // The limit was asked at the start. The disk may have been filled since.
      if (part.length > room.free()) throw diskFull();
      const file = this.#uploadPath(scope, id);
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const handle = await open(file, constants.O_CREAT | constants.O_WRONLY, 0o600);
      try {
        await writeAll(handle, part, offset);
      } catch (error) {
        // A full disk, say. Half a part must not count, as the app would send the whole of it again.
        await handle.truncate(offset);
        throw error;
      } finally {
        await handle.close();
      }
      return offset + part.length;
    });
  }

  /** Makes a complete upload a blob. Asked again afterwards, it says the same again. */
  commit(scope: BlobScope, id: string, sha256: string): Promise<BlobInfo> {
    return this.#inTurn(scope, id, async () => {
      const { done, size } = this.#use(scope, (db, of) => ({
        done: blobRow(db, of, id),
        size: uploadSize(db, of, id),
      }));
      if (done) {
        if (raw(sha256).equals(done.sha256)) return { id, size: done.size, day: done.day };
        throw new ApiError(409, 'blob_exists', 'There is a blob with this ID already.');
      }
      if (size === null) throw noUpload();
      const received = await this.#received(scope, id);
      if (received !== size) {
        throw new ApiError(409, 'incomplete', `The server has ${received} of ${size} bytes.`);
      }

      const from = this.#uploadPath(scope, id);
      const handle = await open(from, 'r+');
      try {
        const hasher = new Bun.CryptoHasher('sha256');
        for await (const chunk of handle.createReadStream({ autoClose: false }))
          hasher.update(chunk);
        if (hasher.digest('base64url') !== sha256) {
          this.#use(scope, (db, of) => removeUpload(db, of, id));
          await rm(from);
          throw new ApiError(409, 'wrong_checksum', 'The bytes are not those of the checksum.');
        }
        await handle.sync();
      } finally {
        await handle.close();
      }
      const to = this.#blobPath(scope, id);
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      await rename(from, to);
      // The new names have to be on the disk as well before the row says that the blob is there.
      for (let folder = dirname(to), n = 0; n < 3; folder = dirname(folder), n++) {
        await syncFolder(folder);
      }

      const day = Math.floor(this.#now() / dayMs);
      const isThere = this.#use(scope, (db, of) =>
        db
          .transaction(() => {
            // Its data may have been deleted while we read the file, and then it must not come back.
            if (uploadSize(db, of, id) === null) return false;
            db.query(
              'INSERT INTO blobs (space, domain, id, size, sha256, day) VALUES (?, ?, ?, ?, ?, ?)',
            ).run(...of, raw(id), size, raw(sha256), day);
            removeUpload(db, of, id);
            return true;
          })
          .immediate(),
      );
      if (!isThere) {
        await rm(to, { force: true });
        throw noUpload();
      }
      return { id, size, day };
    });
  }

  /** The file, its size and its checksum, or null if there is no such blob. */
  find(scope: BlobScope, id: string): { path: string; size: number; sha256: string } | null {
    const row = this.#use(scope, (db, of) => blobRow(db, of, id));
    if (!row) return null;
    const sha256 = Buffer.from(row.sha256).toString('base64url');
    return { path: this.#blobPath(scope, id), size: row.size, sha256 };
  }

  list(scope: BlobScope, after: string | undefined): BlobsResponse {
    return this.#use(scope, (db, of) => {
      const rows = db
        .query<{ id: Uint8Array; size: number; day: number }, [string, string, Uint8Array, number]>(
          `SELECT id, size, day FROM blobs ${where} AND id > ? ORDER BY id LIMIT ?`,
        )
        .all(...of, after === undefined ? new Uint8Array() : raw(after), pageBlobs + 1);
      const blobs = rows
        .slice(0, pageBlobs)
        .map(({ id, ...rest }) => ({ id: Buffer.from(id).toString('base64url'), ...rest }));
      return { epoch: epochOf(db, scope), blobs, more: rows.length > pageBlobs };
    });
  }

  /** Removes the blob, or the upload that has not come that far. */
  delete(scope: BlobScope, id: string): Promise<void> {
    return this.#inTurn(scope, id, async () => {
      this.#use(scope, (db, of) => {
        db.query(`DELETE FROM blobs ${where} AND id = ?`).run(...of, raw(id));
        removeUpload(db, of, id);
      });
      await rm(this.#blobPath(scope, id), { force: true });
      await rm(this.#uploadPath(scope, id), { force: true });
    });
  }

  /** Whoever has not finished within a day starts again. */
  endOldUploads(orgId?: string): void {
    for (const org of orgId === undefined ? this.#organisations() : [orgId]) {
      const old = this.#tenants.use(org, (db) =>
        db
          .query<{ space: string; domain: string; id: Uint8Array }, [number]>(
            'DELETE FROM uploads WHERE started_at < ? RETURNING space, domain, id',
          )
          .all(this.#now() - dayMs),
      );
      for (const { space, domain, id } of old) {
        const scope = { orgId: org, space, domain };
        rmSync(this.#uploadPath(scope, Buffer.from(id).toString('base64url')), { force: true });
      }
    }
  }

  /** Everything one person has stored, or one app of theirs. */
  deleteAll(orgId: string, space: string, only?: string): void {
    for (const table of ['blobs', 'uploads'] as const) {
      const gone = this.#tenants.use(orgId, (db) =>
        db
          .query<{ domain: string; id: Uint8Array }, [string, string | null]>(
            `DELETE FROM ${table} WHERE space = ?1 AND domain = coalesce(?2, domain)
             RETURNING domain, id`,
          )
          .all(space, only ?? null),
      );
      for (const { domain, id } of gone) {
        const name = Buffer.from(id).toString('base64url');
        rmSync(this.#path({ orgId, space, domain }, table, name), { force: true });
      }
    }
  }

  /** For the start only, while nobody is served: removes every file that has no row. */
  cleanUp(): void {
    this.endOldUploads();
    for (const orgId of this.#organisations()) {
      for (const [table, folder] of [
        ['blobs', 'blobs'],
        ['uploads', 'uploads'],
      ] as const) {
        const known = this.#tenants.use(orgId, (db) => {
          const rows = db
            .query<{ space: string; domain: string; id: Uint8Array }, []>(
              `SELECT space, domain, id FROM ${table}`,
            )
            .all();
          return new Set(
            rows.map((row) => join(folderOf(row), Buffer.from(row.id).toString('hex'))),
          );
        });
        const root = join(this.#dataDir, 'orgs', orgId, folder);
        for (const name of filesBelow(root)) if (!known.has(name)) rmSync(join(root, name));
      }
    }
  }

  #organisations(): string[] {
    return foldersIn(join(this.#dataDir, 'orgs'));
  }

  #use<T>(scope: BlobScope, run: (db: Database, of: [string, string]) => T): T {
    // The pool forbids promises, and so do we: nothing here waits for a file inside `run`.
    return this.#tenants.use<unknown>(scope.orgId, (db) =>
      run(db, [scope.space, scope.domain]),
    ) as T;
  }

  async #received(scope: BlobScope, id: string): Promise<number> {
    try {
      return (await stat(this.#uploadPath(scope, id))).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw error;
    }
  }

  #blobPath = (scope: BlobScope, id: string) => this.#path(scope, 'blobs', id);
  #uploadPath = (scope: BlobScope, id: string) => this.#path(scope, 'uploads', id);
  // In hex, since some file systems do not tell capitals from small letters.
  #path(scope: BlobScope, folder: string, id: string): string {
    const org = join(this.#dataDir, 'orgs', scope.orgId);
    return join(org, folder, folderOf(scope), raw(id).toString('hex'));
  }

  async #inTurn<T>(scope: BlobScope, id: string, work: () => Promise<T>): Promise<T> {
    const key = this.#blobPath(scope, id);
    const mine = (this.#turns.get(key) ?? Promise.resolve()).then(work);
    const settled = mine.catch(() => {});
    this.#turns.set(key, settled);
    try {
      return await mine;
    } finally {
      if (this.#turns.get(key) === settled) this.#turns.delete(key);
    }
  }
}

const raw = (id: string) => Buffer.from(id, 'base64url');

const noUpload = () => new ApiError(404, 'not_found', 'There is no such upload.');

/** Apps choose their IDs, so two domains may choose the same one. A domain is no safe name for a folder. */
const folderOf = ({ space, domain }: { space: string; domain: string }) =>
  createHash('sha256').update(`${space}\0${domain}`).digest('hex').slice(0, 32);

/** For the backup: every complete blob in a tenant's database, `file` below the folder `blobs`, `sha256` in hex. */
export function blobFiles(database: string): { file: string; size: number; sha256: string }[] {
  const db = new Database(database);
  try {
    return db
      .query<
        { space: string; domain: string; id: Uint8Array; size: number; sha256: Uint8Array },
        []
      >('SELECT space, domain, id, size, sha256 FROM blobs')
      .all()
      .map(({ id, size, sha256, ...of }) => ({
        file: join(folderOf(of), Buffer.from(id).toString('hex')),
        size,
        sha256: Buffer.from(sha256).toString('hex'),
      }));
  } finally {
    db.close();
  }
}

const blobRow = (db: Database, of: [string, string], id: string) =>
  db
    .query<BlobRow, [string, string, Uint8Array]>(
      `SELECT size, day, sha256 FROM blobs ${where} AND id = ?`,
    )
    .get(...of, raw(id));

const uploadSize = (db: Database, of: [string, string], id: string) =>
  db
    .query<{ size: number }, [string, string, Uint8Array]>(
      `SELECT size FROM uploads ${where} AND id = ?`,
    )
    .get(...of, raw(id))?.size ?? null;

function removeUpload(db: Database, of: [string, string], id: string): void {
  db.query(`DELETE FROM uploads ${where} AND id = ?`).run(...of, raw(id));
}

async function writeAll(handle: FileHandle, bytes: Uint8Array, position: number): Promise<void> {
  let written = 0;
  while (written < bytes.length) {
    const left = bytes.length - written;
    written += (await handle.write(bytes, written, left, position + written)).bytesWritten;
  }
}

async function syncFolder(folder: string): Promise<void> {
  const handle = await open(folder, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function foldersIn(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

const filesBelow = (root: string) =>
  foldersIn(root).flatMap((name) => readdirSync(join(root, name)).map((file) => join(name, file)));

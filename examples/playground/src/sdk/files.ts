// SPDX-License-Identifier: Apache-2.0
import type { BlobInfo, Hestia } from 'hestia-client';
import { Told } from './errors.ts';
import type { SyncState } from './sync.ts';

const collection = 'files';

/**
 * The content is a blob, which Hestia knows by an ID and a size only. Name and type are in a record of their own, so
 * they are encrypted too, and other devices learn of the file through the sync.
 */
export interface StoredFile {
  readonly key: string;
  readonly rev: number;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export const filesOf = (state: SyncState): StoredFile[] =>
  state.items(collection).flatMap(({ key, rev, value }) => {
    const { id, name, type, size } = value as Partial<StoredFile>;
    const whole =
      typeof id === 'string' &&
      typeof name === 'string' &&
      typeof type === 'string' &&
      typeof size === 'number';
    return whole ? [{ key, rev, id, name, type, size }] : [];
  });

/**
 * Give the same `key` and content again to go on where an attempt broke off. The content goes first and the record
 * last, so that no device ever learns of a file that is not there yet.
 */
export async function upload(
  hestia: Hestia,
  key: string,
  file: File,
  options: { onProgress?: (sent: number) => void; signal?: AbortSignal } = {},
): Promise<void> {
  const { id } = await hestia.blobs.upload(key, file, options);
  const value = { id, name: file.name, type: file.type, size: file.size };
  // A conflict here is this device's own earlier attempt, whose answer was lost: the same file.
  await hestia.records.write([{ collection, key, base: 0, value }]);
}

/** `range` fetches a part only, such as the place in a film someone has jumped to. */
export async function download(
  hestia: Hestia,
  file: StoredFile,
  range?: { start: number; end: number },
): Promise<Blob> {
  const content = await hestia.blobs.download(file.id, range);
  // Another device has deleted it, and this one has not heard of it yet.
  if (!content) throw new Told(`${file.name} is no longer on the server.`);
  return new Blob([content], { type: file.type });
}

/** The other way round than uploading: first nobody finds it any more, then the content goes. */
export async function deleteFile(hestia: Hestia, { key, rev, id }: StoredFile): Promise<void> {
  await hestia.records.write([{ collection, key, base: rev, deleted: true }]);
  await hestia.blobs.delete(id);
}

/**
 * Content no record names, left by an app that was closed between two steps. The server cannot know what is in use, so
 * the app looks after it. What is younger than two days may be on its way right now, on another device.
 */
export async function findLeftovers(
  hestia: Hestia,
  known: readonly StoredFile[],
  today = Math.floor(Date.now() / 86_400_000),
): Promise<BlobInfo[]> {
  const used = new Set(known.map(({ id }) => id));
  const left: BlobInfo[] = [];
  let after: string | undefined;
  for (let more = true; more; ) {
    const page = await hestia.blobs.list(after);
    left.push(...page.blobs.filter(({ id, day }) => !used.has(id) && day <= today - 2));
    after = page.blobs.at(-1)?.id;
    more = page.more && after !== undefined;
  }
  return left;
}

export async function deleteLeftovers(hestia: Hestia, left: readonly BlobInfo[]): Promise<void> {
  for (const { id } of left) await hestia.blobs.delete(id);
}

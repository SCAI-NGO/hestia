// SPDX-License-Identifier: Apache-2.0
import { createSHA256 } from 'hash-wasm';
import { BlobInfo, BlobProgress, BlobsResponse, ErrorBody } from 'hestia-protocol';
import {
  chunkBytes,
  chunkCount,
  chunkPlace,
  contentSize,
  type Format,
  fromBase64url,
  sealedSize,
  toBase64url,
} from 'hestia-vault';
import { type Api, read, senseless } from './api.ts';
import { HestiaError } from './http.ts';
import { translated } from './vault.ts';

/** Files of the app, encrypted here piece by piece. */
export interface Blobs {
  /**
   * Stores a file under a name of the app's choice and gives its ID; keep that in a record, with the name and the type.
   * If it breaks off, call it again with the same name and content within a day, and it goes on where it stopped.
   * `onProgress` hears how many bytes of the file have arrived.
   */
  upload(
    key: string,
    content: Blob,
    options?: { onProgress?: (sent: number) => void; signal?: AbortSignal },
  ): Promise<{ id: string; size: number }>;
  /** The file, or the part from `start` up to but not including `end`. Null if the server does not have it. */
  download(
    id: string,
    range?: { start: number; end: number },
    options?: { signal?: AbortSignal },
  ): Promise<Blob | null>;
  /** All files, a page at a time. `size` is the encrypted size, `day` counts from 1970. */
  list(after?: string): Promise<BlobsResponse>;
  /** Also ends an upload that has not finished. No error if there is none. */
  delete(id: string): Promise<void>;
}

export type RawBlobs = Pick<Blobs, 'list' | 'delete'>;

const json = { 'Content-Type': 'application/json' };
const pathOf = (id: string) => {
  // In the address, "../records" would lead elsewhere.
  if (!/^[\w-]{22}$/.test(id)) throw new HestiaError('refused', 'This is not the ID of a file.');
  return `/blobs/${id}`;
};

export function rawBlobsOf(api: Api): RawBlobs {
  return {
    async list(after) {
      const query = after === undefined ? '' : `?after=${encodeURIComponent(after)}`;
      const page = await read(await api(`/blobs${query}`, { method: 'GET' }), BlobsResponse);
      // Or an app that asks for the next page would ask for ever.
      if (page.more && (page.blobs.length === 0 || page.blobs.at(-1)?.id === after)) {
        throw senseless();
      }
      return page;
    },
    async delete(id) {
      await api(pathOf(id), { method: 'DELETE' }, [204]);
    },
  };
}

export function blobsOf(api: Api, raw: RawBlobs, format: () => Promise<Format>): Blobs {
  /** How much the server has of an upload, or `done`. */
  const begin = async (id: string, size: number, signal: AbortSignal | undefined) => {
    const body = JSON.stringify({ id, size });
    const request = { method: 'POST', headers: json, body, signal };
    const answer = await api('/blobs', request, [200, 409]);
    if (answer.status === 409) {
      const { error } = await read(answer, ErrorBody);
      // The ID comes from the content, so it can only be this one.
      if (error.code === 'blob_exists') return 'done';
      throw new HestiaError('refused', error.message, 409);
    }
    const { received } = await read(answer, BlobProgress);
    if (received > size) throw senseless();
    return received;
  };

  return {
    ...raw,
    async upload(key, content, { onProgress, signal } = {}) {
      const vault = await format();
      const file = await translated(() => vault.readFile(key, content));
      const id = toBase64url(file.id);
      const size = sealedSize(content.size);
      const result = { id, size: content.size };
      const start = await begin(id, size, signal);
      if (start === 'done') {
        onProgress?.(content.size);
        return result;
      }
      let received = start;
      let at = 0;
      const hasher = await createSHA256();
      const sealing = vault.sealFile(file);
      for (;;) {
        const { done, value: piece } = await translated(() => sealing.next());
        if (done) break;
        signal?.throwIfAborted();
        hasher.update(piece);
        const end = at + piece.length;
        if (end > received) {
          const request = {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/octet-stream', 'Upload-Offset': `${received}` },
            body: piece.slice(received - at),
            signal,
          };
          const answer = await read(await api(pathOf(id), request), BlobProgress);
          if (answer.received !== end) throw senseless();
          received = end;
          onProgress?.(contentUpTo(end, content.size));
        }
        at = end;
      }
      const sha256 = toBase64url(hasher.digest('binary') as Uint8Array<ArrayBuffer>);
      const commit = { method: 'POST', headers: json, body: JSON.stringify({ sha256 }), signal };
      const info = await read(await api(`${pathOf(id)}/commit`, commit), BlobInfo);
      if (info.id !== id || info.size !== size) throw senseless();
      return result;
    },

    async download(id, range, { signal } = {}) {
      const path = pathOf(id);
      if (range && !(range.start >= 0 && range.start <= range.end)) {
        throw new RangeError('A range begins before it ends.');
      }
      const vault = await format();
      const name = fromBase64url(id);
      /** Bytes of the encrypted file, `end` exclusive, and how long it is. */
      const fetch = async (start: number, end: number) => {
        const headers = { Range: `bytes=${start}-${end - 1}` };
        const answer = await api(path, { method: 'GET', headers, signal }, [206, 404]);
        if (answer.status === 404) return null;
        const says = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(answer.headers.get('Content-Range') ?? '');
        const [, first, last, size] = (says ?? []).map(Number);
        const bytes = new Uint8Array(await answer.arrayBuffer());
        if (size === undefined || last === undefined || first !== start) throw senseless();
        if (last !== Math.min(end, size) - 1 || bytes.length !== last + 1 - start) {
          throw senseless();
        }
        return { bytes, size };
      };

      const from = Math.floor((range?.start ?? 0) / chunkBytes);
      // The first bytes say which key it is. Usually the first piece is wanted as well.
      const head = await fetch(0, from === 0 && range?.end !== 0 ? chunkPlace(0).end : 4);
      if (!head) return null;
      const header = head.bytes.slice(0, 4);
      const { size } = head;
      const end = Math.min(range?.end ?? Number.POSITIVE_INFINITY, contentSize(size));
      const start = Math.min(range?.start ?? 0, end);
      const parts: Blob[] = [];
      // Where a file ends is the server's word until its last piece has been opened. So that one is opened whenever less
      // comes back than was asked for, even nothing: an app that reads on until nothing comes would take a file that was
      // cut off for whole. It also shows that an empty file is meant to be empty.
      const toTheEnd = range === undefined || range.end > contentSize(size);
      const until = toTheEnd ? chunkCount(size) : Math.ceil(end / chunkBytes);
      const first = toTheEnd ? Math.min(from, until - 1) : from;
      for (let n = first; n < until && (toTheEnd || start < end); n++) {
        const place = chunkPlace(n);
        const piece =
          n === 0 && from === 0
            ? head.bytes.slice(place.start)
            : (await fetch(place.start, Math.min(place.end, size)))?.bytes;
        // Deleted in the meantime.
        if (!piece) return null;
        const opened = await translated(() => vault.openChunk(name, header, n, size, piece));
        const base = n * chunkBytes;
        parts.push(new Blob([opened.slice(Math.max(0, start - base), end - base)]));
      }
      return new Blob(parts);
    },
  };
}

/** How much of the file is in the first `sent` bytes of what is sent. */
const contentUpTo = (sent: number, size: number) => Math.min(size, contentSize(sent));

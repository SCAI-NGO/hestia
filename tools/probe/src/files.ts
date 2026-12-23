// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { BlobInfo, BlobProgress, blobPartBytes } from 'hestia-protocol';
import type { App } from './app.ts';
import { parse } from './connection.ts';

/** Says how large the file will be, and hears how much of it is there already. */
export async function start(app: App, id: string, size: number): Promise<number> {
  const answer = await app.ask('/blobs', { method: 'POST', body: { id, size } });
  return (await parse(BlobProgress, answer, '/blobs')).received;
}

export async function sendPart(app: App, id: string, offset: number, part: Uint8Array) {
  const headers = { 'Upload-Offset': String(offset), 'Content-Type': 'application/octet-stream' };
  const call = { method: 'PATCH', headers, body: part } as const;
  return (await parse(BlobProgress, await app.ask(`/blobs/${id}`, call), '/blobs/:id')).received;
}

/** Sends what the server lacks, and completes the file. */
export async function upload(app: App, id: string, bytes: Uint8Array): Promise<BlobInfo> {
  let received = await start(app, id, bytes.length);
  while (received < bytes.length) {
    received = await sendPart(
      app,
      id,
      received,
      bytes.subarray(received, received + blobPartBytes),
    );
  }
  const sha256 = createHash('sha256').update(bytes).digest('base64url');
  const call = { method: 'POST', body: { sha256 } } as const;
  const path = `/blobs/${id}/commit`;
  return parse(BlobInfo, await app.ask(path, call), '/blobs/:id/commit');
}

/** All of it, or the bytes from `first` to `last`. */
export async function download(app: App, id: string, first?: number, last?: number) {
  const headers = first === undefined ? {} : { Range: `bytes=${first}-${last}` };
  const expected = [first === undefined ? 200 : 206];
  return (await app.ask(`/blobs/${id}`, { headers }, expected)).bytes();
}

export async function remove(app: App, id: string): Promise<void> {
  await app.ask(`/blobs/${id}`, { method: 'DELETE' });
}

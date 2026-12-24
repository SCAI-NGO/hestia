// SPDX-License-Identifier: AGPL-3.0-only
import { BlobCommitRequest, BlobId, BlobStartRequest, blobPartBytes } from 'hestia-protocol';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import type { AppDeps, AppEnv } from '../app.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';
import { readRequest, sizeLimit } from '../http/request.ts';
import { roomOf } from '../storage/room.ts';
import type { BlobScope } from './store.ts';

/** Files of an app, under `/api/v1/blobs`: sent in parts, given out whole or in part. */
export function blobRoutes(
  { config, control, blobs }: Pick<AppDeps, 'config' | 'control' | 'blobs'>,
  requireBlobs: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireBlobs);
  app.use(sizeLimit(blobPartBytes));

  const scopeOf = ({ var: { access } }: Context<AppEnv & AccessEnv>): BlobScope => ({
    orgId: access.orgId,
    space: access.spaceId,
    domain: access.domain,
  });
  const roomFor = (c: Context<AppEnv & AccessEnv>) =>
    roomOf({ config, control }, c.var.access.userId);
  const checkId = (value: string | undefined) => {
    const id = v.safeParse(BlobId, value);
    if (id.success) return id.output;
    throw new ApiError(400, 'bad_request', 'A blob ID has 16 bytes, in base64url.');
  };
  const noBlob = () => new ApiError(404, 'not_found', 'There is no such blob.');

  app.post('/', async (c) => {
    const { id, size } = await readRequest(c, BlobStartRequest);
    if (size > config.maxBlobBytes) {
      const most = config.maxBlobBytes;
      throw new ApiError(413, 'too_large', `This server takes blobs of up to ${most} bytes.`);
    }
    return c.json({ received: await blobs.start(scopeOf(c), id, size, roomFor(c)) });
  });

  app.patch('/:id', async (c) => {
    const id = checkId(c.req.param('id'));
    const offset = c.req.header('Upload-Offset') ?? '';
    if (!/^\d{1,15}$/.test(offset)) {
      throw new ApiError(400, 'bad_request', 'Upload-Offset must say where the part begins.');
    }
    // Whole before the file is touched, so that a slow or broken line holds up nobody and leaves no half a part.
    const part = new Uint8Array(await c.req.arrayBuffer());
    if (part.length === 0) throw new ApiError(400, 'bad_request', 'The part is empty.');
    return c.json({ received: await blobs.add(scopeOf(c), id, Number(offset), part, roomFor(c)) });
  });

  app.post('/:id/commit', async (c) => {
    const id = checkId(c.req.param('id'));
    const { sha256 } = await readRequest(c, BlobCommitRequest);
    return c.json(await blobs.commit(scopeOf(c), id, sha256));
  });

  app.get('/', (c) => {
    const after = c.req.query('after');
    return c.json(blobs.list(scopeOf(c), after === undefined ? undefined : checkId(after)));
  });

  app.get('/:id', async (c) => {
    const found = blobs.find(scopeOf(c), checkId(c.req.param('id')));
    if (!found) throw noBlob();
    const { path, size, sha256 } = found;
    const file = Bun.file(path);
    if (!(await file.exists())) {
      console.error('A blob is in the index, but its file is missing.');
      throw noBlob();
    }
    c.header('Content-Type', 'application/octet-stream');
    c.header('Accept-Ranges', 'bytes');
    c.header('ETag', `"${sha256}"`);
    const range = rangeOf(c.req.header('Range'), size);
    if (range === null) {
      // Small ones from memory, as below.
      const body = size <= blobPartBytes ? await file.arrayBuffer() : file.stream();
      return c.body(body, 200, { 'Content-Length': `${size}` });
    }
    if (range === 'outside') {
      throw new ApiError(416, 'wrong_range', `The blob has ${size} bytes.`, {
        'Content-Range': `bytes */${size}`,
      });
    }
    const [first, last] = range;
    const part = file.slice(first, last + 1);
    // An app that reads piece by piece gets each at once: a stream from a file holds up some of them by 60 ms.
    const body = part.size > blobPartBytes ? part.stream() : await part.arrayBuffer();
    return c.body(body, 206, {
      'Content-Length': `${last + 1 - first}`,
      'Content-Range': `bytes ${first}-${last}/${size}`,
    });
  });

  app.delete('/:id', async (c) => {
    await blobs.delete(scopeOf(c), checkId(c.req.param('id')));
    return c.body(null, 204);
  });

  return app;
}

/** The first and the last byte asked for. Null, meaning the whole, for everything RFC 9110 lets a server ignore. */
function rangeOf(header: string | undefined, size: number): [number, number] | 'outside' | null {
  const [, from, to] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header ?? '') ?? [];
  if (from === undefined || to === undefined || (from === '' && to === '')) return null;
  if (from === '') return to === '0' ? 'outside' : [Math.max(0, size - Number(to)), size - 1];
  const first = Number(from);
  const last = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (first >= size) return 'outside';
  return to !== '' && Number(to) < first ? null : [first, last];
}

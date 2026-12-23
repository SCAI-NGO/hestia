// SPDX-License-Identifier: AGPL-3.0-only
import {
  BatchRequest,
  type BatchResponse,
  GetRequest,
  type GetResponse,
  limits,
  requestBytes,
  type WriteItem,
} from 'hestia-protocol';
import { Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import type { AppDeps, AppEnv } from '../app.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';
import { readRequest, sizeLimit } from '../http/request.ts';
import { roomOf } from '../storage/room.ts';
import { applyBatch, epochOf, getRecords, readChanges } from './store.ts';

const dayMs = 24 * 60 * 60 * 1000;

/** What the form of a single item cannot show. */
function checkBatch(items: readonly WriteItem[]): void {
  if (items.some(({ base, rev }) => rev <= base)) {
    throw new ApiError(400, 'bad_revision', 'A new revision must be higher than its base.');
  }
  if (new Set(items.map(({ collection, id }) => `${collection}.${id}`)).size < items.length) {
    throw new ApiError(400, 'duplicate_record', 'A batch may hold each record only once.');
  }
  const sizes = items.map(({ body }) => Buffer.byteLength(body, 'base64url'));
  if (sizes.some((size) => size > limits.recordBytes)) {
    throw new ApiError(413, 'record_too_large', 'A record is too large.');
  }
  if (sizes.reduce((sum, size) => sum + size, 0) > limits.batchBytes) {
    throw new ApiError(413, 'batch_too_large', 'The batch is too large. Split it.');
  }
}

/** Asked for in the address, so all of it is text. Each at most once, and nothing we do not know. */
const ChangesQuery = v.strictObject({
  since: v.pipe(v.string(), v.regex(/^\d{1,16}$/), v.transform(Number), v.safeInteger()),
  bodies: v.optional(v.picklist(['true', 'false']), 'true'),
});

/** Writing and reading records, under `/api/v1/records`. */
export function recordRoutes(
  {
    config,
    control,
    tenants,
    signals,
    now,
  }: Required<Pick<AppDeps, 'config' | 'control' | 'tenants' | 'signals' | 'now'>>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  // The token first: a stranger's body is not even read.
  app.use(requireRecords);
  app.use(sizeLimit(requestBytes));

  app.post('/batch', async (c) => {
    const { items, mode } = await readRequest(c, BatchRequest);
    checkBatch(items);
    const { orgId, userId, spaceId, domain } = c.var.access;
    const room = roomOf({ config, control }, userId);
    const today = Math.floor(now() / dayMs);
    const answer = tenants.use(
      orgId,
      (db): BatchResponse => ({
        epoch: epochOf(db, { space: spaceId, domain }),
        results: applyBatch(db, { space: spaceId, domain }, items, today, mode, room),
      }),
    );
    const written = answer.results.flatMap((result) => (result.status === 'ok' ? result.seq : []));
    if (written.length > 0) {
      signals.publish(c.var.access, { epoch: answer.epoch, seq: Math.max(...written) });
    }
    const refused = mode === 'all' && answer.results.some(({ status }) => status !== 'ok');
    return c.json(answer, refused ? 409 : 200);
  });

  app.post('/get', async (c) => {
    const { records } = await readRequest(c, GetRequest);
    const { orgId, spaceId, domain } = c.var.access;
    const answer = tenants.use(
      orgId,
      (db): GetResponse => ({
        epoch: epochOf(db, { space: spaceId, domain }),
        records: getRecords(db, { space: spaceId, domain }, records),
      }),
    );
    return c.json(answer);
  });

  app.get('/changes', (c) => {
    const params = [...new URL(c.req.url).searchParams];
    const query = v.safeParse(ChangesQuery, Object.fromEntries(params));
    if (!query.success || new Set(params.map(([name]) => name)).size < params.length) {
      throw new ApiError(400, 'bad_request', 'The request does not have the expected form.');
    }
    const { since, bodies } = query.output;
    const { orgId, spaceId, domain } = c.var.access;
    const answer = tenants.use(orgId, (db) =>
      // Both from one state: a restore may not come in between.
      db.transaction(() => ({
        epoch: epochOf(db, { space: spaceId, domain }),
        ...readChanges(db, { space: spaceId, domain }, since, bodies === 'true'),
      }))(),
    );
    return c.json(answer);
  });

  return app;
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import {
  BatchRequest,
  type BatchResponse,
  GetRequest,
  type GetResponse,
  limits,
  type WriteItem,
} from 'hestia-protocol';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import type { AppDeps, AppEnv } from '../app.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';
import { applyBatch, getRecords } from './store.ts';

// A full batch in base64url, which adds a third, with room for the rest of the JSON.
const requestBytes = 6 * 1024 * 1024;
const dayMs = 24 * 60 * 60 * 1000;

/** The checked body. The errors tell apart what a developer has to do about it, and never repeat what was sent. */
async function readRequest<const S extends v.GenericSchema>(
  c: Context,
  schema: S,
): Promise<v.InferOutput<S>> {
  const body: unknown = await c.req.json().catch(() => undefined);
  const result = v.safeParse(schema, body);
  if (result.success) return result.output;
  // Valibot reports a field that a strict object does not have as one that may never be there.
  if (result.issues.some((i) => i.type === 'strict_object' && i.expected === 'never')) {
    throw new ApiError(400, 'unknown_field', 'The request has a field that does not belong there.');
  }
  // Only the lists have a greatest length.
  if (result.issues.some((i) => i.type === 'max_length')) {
    throw new ApiError(
      400,
      'too_many_items',
      `One request holds at most ${limits.batchItems} records.`,
    );
  }
  throw new ApiError(400, 'bad_request', 'The request does not have the expected form.');
}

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

const epochOf = (db: Database) =>
  db.query<{ epoch: string }, []>('SELECT epoch FROM meta').get()?.epoch as string;

/** Writing and reading records, under `/api/v1/records`. */
export function recordRoutes(
  { tenants, now }: Required<Pick<AppDeps, 'tenants' | 'now'>>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  // The token first: a stranger's body is not even read.
  app.use(requireRecords);
  app.use(
    bodyLimit({
      maxSize: requestBytes,
      onError: () => {
        throw new ApiError(413, 'too_large', 'The request is too large.');
      },
    }),
  );

  app.post('/batch', async (c) => {
    const { items } = await readRequest(c, BatchRequest);
    checkBatch(items);
    const { orgId, spaceId, domain } = c.var.access;
    const today = Math.floor(now() / dayMs);
    const answer = tenants.use(
      orgId,
      (db): BatchResponse => ({
        epoch: epochOf(db),
        results: applyBatch(db, { space: spaceId, domain }, items, today),
      }),
    );
    return c.json(answer, answer.results.every(({ status }) => status === 'ok') ? 200 : 409);
  });

  app.post('/get', async (c) => {
    const { records } = await readRequest(c, GetRequest);
    const { orgId, spaceId, domain } = c.var.access;
    const answer = tenants.use(
      orgId,
      (db): GetResponse => ({
        epoch: epochOf(db),
        records: getRecords(db, { space: spaceId, domain }, records),
      }),
    );
    return c.json(answer);
  });

  return app;
}

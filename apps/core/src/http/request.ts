// SPDX-License-Identifier: AGPL-3.0-only
import { limits } from 'hestia-protocol';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { ApiError } from './errors.ts';

export const sizeLimit = (maxSize: number): MiddlewareHandler =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(413, 'too_large', 'The request is too large.');
    },
  });

/**
 * Waits for the whole body and leaves it for whoever reads it next. Whoever sends it decides how long that takes: the
 * server ends a line only when nothing at all moves on it.
 */
export async function receiveBody(c: Context, maxSize: number): Promise<void> {
  if (!c.req.raw.body) return;
  await sizeLimit(maxSize)(c, async () => {
    const body = await c.req.arrayBuffer();
    c.req.raw = new Request(c.req.raw, { body });
  });
}

/** The checked body. The errors tell apart what a developer has to do about it, and never repeat what was sent. */
export async function readRequest<const S extends v.GenericSchema>(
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

// SPDX-License-Identifier: AGPL-3.0-only
import { EnvelopeLabel, EnvelopeRequest, envelopeLimits } from 'hestia-protocol';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import type { AppDeps, AppEnv } from '../app.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';
import { readRequest, sizeLimit } from '../http/request.ts';
import { deleteEnvelope, getEnvelope, listEnvelopes, putEnvelope } from './store.ts';

/** Small packages in which an app keeps wrapped keys, under `/api/v1/envelopes`. Hestia cannot open them. */
export function envelopeRoutes(
  { tenants, now }: Required<Pick<AppDeps, 'tenants' | 'now'>>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireRecords);
  // Base64url adds a third, and the JSON around it is short.
  app.use(sizeLimit(envelopeLimits.bodyBytes * 1.5));

  const seconds = () => Math.floor(now() / 1000);
  const labelOf = (c: Context) => {
    const label = v.safeParse(EnvelopeLabel, c.req.param('label'));
    if (label.success) return label.output;
    throw new ApiError(
      400,
      'bad_label',
      'A label has 1 to 64 of the characters a-z, 0-9, ., _, -.',
    );
  };

  app.get('/', (c) => {
    const { orgId, spaceId: space, domain } = c.var.access;
    const envelopes = tenants.use(orgId, (db) => listEnvelopes(db, { space, domain }, seconds()));
    return c.json({ envelopes });
  });

  app.get('/:label', (c) => {
    const { orgId, spaceId: space, domain } = c.var.access;
    const label = labelOf(c);
    const found = tenants.use(orgId, (db) => getEnvelope(db, { space, domain }, label, seconds()));
    if (!found) throw new ApiError(404, 'not_found', 'There is no such key envelope.');
    return c.json(found);
  });

  app.put('/:label', async (c) => {
    const label = labelOf(c);
    const { base, body, expiresAt } = await readRequest(c, EnvelopeRequest);
    if (Buffer.byteLength(body, 'base64url') > envelopeLimits.bodyBytes) {
      throw new ApiError(413, 'too_large', 'The key envelope is too large.');
    }
    // Written all the same it would be gone at once, and a device whose clock is wrong would never know.
    if (expiresAt !== null && expiresAt <= seconds()) {
      throw new ApiError(400, 'already_expired', 'The key envelope would have expired already.');
    }
    const { orgId, spaceId: space, domain } = c.var.access;
    const result = tenants.use(orgId, (db) =>
      putEnvelope(db, { space, domain }, { label, base, body, expiresAt }, seconds()),
    );
    return c.json(result, result.status === 'ok' ? 200 : 409);
  });

  app.delete('/:label', (c) => {
    const { orgId, spaceId: space, domain } = c.var.access;
    const label = labelOf(c);
    tenants.use(orgId, (db) => deleteEnvelope(db, { space, domain }, label));
    return c.body(null, 204);
  });

  return app;
}

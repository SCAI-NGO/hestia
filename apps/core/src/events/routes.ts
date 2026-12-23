// SPDX-License-Identifier: AGPL-3.0-only
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { findGrant } from '../oauth/tokens.ts';
import { feedState } from '../records/store.ts';

/** The live signal, under `/api/v1/events`: that something has changed, not what. */
export function eventRoutes(
  {
    control,
    tenants,
    signals,
    now,
  }: Required<Pick<AppDeps, 'control' | 'tenants' | 'signals' | 'now'>>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireRecords);
  app.get('/', (c) => {
    const { access } = c.var;
    const { orgId, spaceId, domain, grantId, expiresAt } = access;
    const allowed = () => now() < expiresAt * 1000 && findGrant(control, grantId) !== null;
    // Nothing can be written between these two: both happen without a pause.
    const state = tenants.use(orgId, (db) => feedState(db, { space: spaceId, domain }));
    return c.body(signals.open(access, state, allowed), 200, {
      'Content-Type': 'text/event-stream',
      // For nginx, should someone put one in front: it would hold the events back.
      'X-Accel-Buffering': 'no',
    });
  });
  return app;
}

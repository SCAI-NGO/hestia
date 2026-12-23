// SPDX-License-Identifier: AGPL-3.0-only
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import { endSessions } from '../auth/sessions.ts';
import type { AccessEnv } from '../http/bearer.ts';

/** What an app can do about its connections, under `/api/v1/connections`. */
export function connectionRoutes(
  { control, now }: Required<Pick<AppDeps, 'control' | 'now'>>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireRecords);

  // For a lost device. Whatever reaches the same data ends, so also the same person's access from another address, and
  // every sign-in to Hestia, with which the device could let the app in again (docs/adr/0033).
  app.post('/end-others', (c) => {
    const { userId, spaceId, domain, grantId } = c.var.access;
    control
      .transaction(() => {
        control
          .query(
            `UPDATE grants SET revoked_at = ?
             WHERE user_id = ? AND space_id = ? AND domain = ? AND id <> ? AND revoked_at IS NULL`,
          )
          .run(Math.floor(now() / 1000), userId, spaceId, domain, grantId);
        endSessions(control, userId);
      })
      .immediate();
    return c.body(null, 204);
  });
  return app;
}
